import { AppTranslationProvider } from "@/i18n"
import MobileHomeSearch from "./MobileHomeSearch"
import { emitAgentRestored } from "@/lib/agentGoneEvents"
import * as sidebarMenus from "./contextMenus/useSidebarContextMenus"
import MobileAppsSheet from "./MobileAppsSheet"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, Show } from "solid-js"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"
import { DittoBackendError } from "@/types/errors"
import type { SharedAgentSummary } from "@/api/agentShares"
import type { ChatAgent } from "@/api/chatAgents"
import { applyChatEmoteEvent, resetChatEmotes } from "@/lib/chatEmote"
import type { Session } from "@/api/sessions"
import {
  channels,
  refreshChannel,
  setChannels,
} from "@/desktop/local-chat-state"
import BotSidebar from "./BotSidebar"
import StudioRail from "./StudioRail"
import { ShellNavigationContext } from "./ShellNavigationContext"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import { MOBILE_LONG_PRESS_MS } from "@/lib/mobileLongPress"
import {
  clearPendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  claimPixelStage,
  latestSidebarBurrow,
  pendingPixelStage,
  resetPixelStage,
} from "@/lib/pixelStage"
import {
  pendingCommandMessages,
  pendingCommandScopeKey,
  setPendingCommandRevision,
} from "@/lib/pendingCommandMessages"
import { setSidebarDrill, useAgentPaneDirectory } from "./agentPane"
import { ensureStudentPrivateThread } from "@/lib/studentPrivateThread"
import { resetChatAppsPrefsForTests } from "./chatAppsPrefs"

const agent = (id: string, extra: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: `${id}-main`,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...extra,
})

const thread = (id: string, extra: Partial<Session> = {}): Session =>
  ({
    id,
    title: id,
    status: "active",
    type: "chat",
    pinned: false,
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    ...extra,
  }) as Session

vi.mock("./CloudDiscordDirectory", () => ({
  CloudDiscordPane: () => <div>Discord directory ready</div>,
}))

vi.mock("@/lib/studentPrivateThread", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/studentPrivateThread")>()),
  ensureStudentPrivateThread: vi.fn(),
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))
const mocks = vi.hoisted(() => ({
  realThreadMenu: false,
  editingSession: (): Session | null => null,
  notifyError: vi.fn(),
  agents: (() => []) as () => ChatAgent[],
  pending: false as boolean | (() => boolean),
  error: (): boolean => false,
  hasMore: false,
  fetching: (() => false) as () => boolean,
  counts: null as null | {
    providers: { provider: string; total: number; unread?: number }[]
  },
  connectorConnections: [] as { provider: string; status: string }[],
  connectorConnectionsSuccess: false,
  laneOptions: [] as { agentId?: () => string; enabled?: () => boolean }[],
  laneRows: [] as Session[],
  lanePhase: (): string => "debounce",
  laneSessions: undefined as ((search: string) => Session[]) | undefined,
  laneError: (): boolean => false,
  laneNext: vi.fn(),
  historyPhase: (): string => "settled",
  historyRetry: vi.fn(),
  sessions: [] as Session[],
  locallyArchived: new Set<string>(),
  recentSessions: undefined as (() => Session[]) | undefined,
  streaming: [] as string[],
  activeThreadId: null as string | null,
  surface: "chat",
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  openMainChat: vi.fn(),
  openSettings: vi.fn(),
  openNewChat: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  sharedAgents: (() => []) as () => SharedAgentSummary[],
  sharedLoading: false,
  openModal: vi.fn(),
  fetchNextPage: vi.fn(),
  retry: vi.fn(),
  deleteThread: vi.fn(async (_id: string, _options?: unknown) => {}),
  dropDeletedChat: vi.fn(() => false),
  updateAgent: vi.fn(async () => ({})),
  confirm: vi.fn(),
  toastSuccess: vi.fn(),
  sections: [] as {
    id: string
    name: string
    position: number
    threadIds: string[]
    agentIds: string[]
  }[],
  agentsAvailable: false,
  createForAgent: vi.fn(),
  fileAgent: vi.fn(),
  unfileAgent: vi.fn(),
  renameSection: vi.fn(),
  removeSection: vi.fn(),
  foldThreads: false,
  focusMainInput: vi.fn(),
  setMessage: vi.fn(),
  graphAlias: "main",
  graphState: null as null | {
    alias: string
    kgID: string
    status: "main" | "resolved" | "loading" | "missing"
    label: string
    canWrite: boolean
    canChat?: boolean
    canAdminister?: boolean
    role?: "owner" | "admin" | "editor" | "student" | "viewer"
    isStudent?: boolean
    owned?: boolean
    mode?: "personal" | "company" | "shared"
    ready: boolean
    companyID?: string
  },
  rowMenuAgents: [] as Array<ChatAgent | undefined>,
}))

vi.mock("@/hooks/activeGraphParam", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/activeGraphParam")>()),
  activeGraphAlias: () => mocks.graphAlias,
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipesList: () => ({ isSuccess: false, data: undefined }),
}))

vi.mock("@/hooks/useThreadMutes", () => ({
  useMutedThreads: () => ({ isSuccess: false, data: undefined }),
  useThreadMuteAudit: () => ({ isSuccess: false, data: undefined }),
  useThreadMuteActions: () => ({
    mute: { mutateAsync: vi.fn(), isPending: false },
    unmute: { mutateAsync: vi.fn(), isPending: false },
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.graphState?.kgID ?? "",
  useActiveGraphState: () => () =>
    mocks.graphState ??
    (mocks.graphAlias === "main"
      ? {
          alias: "main",
          kgID: "",
          status: "main" as const,
          label: "Personal Space",
          canWrite: true,
          canAdminister: true,
          owned: true,
          mode: "personal" as const,
          ready: true,
        }
      : {
          alias: mocks.graphAlias,
          kgID: "",
          status: "missing" as const,
          label: "Unavailable Space",
          canWrite: false,
          owned: false,
          ready: false,
        }),
}))

vi.mock("@/hooks/useChatSections", () => ({
  useChatSections: () => ({
    sections: () => mocks.sections,
    sectionOf: (threadId: string) =>
      mocks.sections.find((section) => section.threadIds.includes(threadId)),
    available: () => true,
    agentsAvailable: () => mocks.agentsAvailable,
    createForAgent: mocks.createForAgent,
    fileAgent: mocks.fileAgent,
    unfileAgent: mocks.unfileAgent,
    rename: mocks.renameSection,
    remove: mocks.removeSection,
  }),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => mocks.agents(),
    isPending: () =>
      typeof mocks.pending === "function" ? mocks.pending() : mocks.pending,
    isError: () => mocks.error(),
    isFetching: () => mocks.fetching(),
    hasNextPage: () => mocks.hasMore,
    fetchNextPage: mocks.fetchNextPage,
    retry: mocks.retry,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  isSupersededPinError: () => false,
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    isLocallyArchived: (id: string) => mocks.locallyArchived.has(id),
    sessions: () => mocks.recentSessions?.() ?? mocks.sessions,
    isThreadUnread: (session: Session) =>
      !!session.unread || (session.unreadMessages ?? 0) > 0,
    sidebarCounts: () => mocks.counts,
    registerThreadMetadata: mocks.register,
    unregisterThreadMetadata: mocks.unregister,
    editingSession: () => mocks.editingSession(),
    setEditingSession: vi.fn(),
    updateThread: vi.fn(async () => {}),
    deleteThread: mocks.deleteThread,
    dropDeletedChat: mocks.dropDeletedChat,
  }),
}))
vi.mock("@/hooks/useAgentShares", () => ({
  useSharedAgentsWithMe: () => ({
    agents: () => mocks.sharedAgents(),
    isLoading: () => mocks.sharedLoading,
  }),
}))
vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorConnections: () => ({
    get data() {
      return mocks.connectorConnections
    },
    get isSuccess() {
      return mocks.connectorConnectionsSuccess
    },
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
    openMainAgent: mocks.openMainAgent,
    openMainChat: mocks.openMainChat,
    openSettings: mocks.openSettings,
    openNewChat: mocks.openNewChat,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.surface,
}))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: (id: string) => mocks.streaming.includes(id),
    streamingThreadIds: () => mocks.streaming,
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 10 },
  useModal: () => ({
    createOpenHandler:
      (...args: unknown[]) =>
      () =>
        mocks.openModal(...args),
  }),
}))
vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: (options: {
    agentId?: () => string
    search: () => string
    enabled?: () => boolean
  }) => {
    const history = mocks.laneOptions.length === 1
    mocks.laneOptions.push(options)
    return {
      sessions: () => mocks.laneSessions?.(options.search()) ?? mocks.laneRows,
      isPending: () =>
        (history ? mocks.historyPhase() : mocks.lanePhase()) === "pending",
      isFetching: () => mocks.lanePhase() === "fetching",
      isError: history
        ? () => mocks.historyPhase() === "error"
        : mocks.laneError,
      hasNextPage: () => mocks.lanePhase() === "more",
      fetchNextPage: mocks.laneNext,
      isSearchPending: () =>
        !!options.search().trim() && mocks.lanePhase() === "debounce",
      refetch: history ? mocks.historyRetry : vi.fn(),
    }
  },
}))
vi.mock("./RemoteSessions", () => ({
  default: (props: { harness?: string }) => (
    <p>remote sessions for {props.harness}</p>
  ),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    focusMainInput: mocks.focusMainInput,
    setMessage: mocks.setMessage,
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () =>
    key === "fold_threads" && mocks.foldThreads,
}))
vi.mock("./AgentRowMenu", () => ({
  default: (props: {
    agent?: ChatAgent
    agentId?: string
    agentName: string
    newThread?: boolean
    onShowHistory?: () => void
    onArchive?: () => void
    onDelete?: () => void
    onNewSection?: () => void
  }) => {
    mocks.rowMenuAgents.push(props.agent)
    return (
      <>
        <button
          aria-label={
            props.agent?.kind === "main" || props.agentId === "main"
              ? `Actions for ${props.agentName}`
              : `Agent actions for ${props.agentName}`
          }
        >
          Actions
        </button>
        {props.newThread !== false && (
          <button aria-label={`New thread in ${props.agentName}`} />
        )}
        {props.onShowHistory && (
          <button
            aria-label={`${props.agentName} chats`}
            onClick={() => props.onShowHistory?.()}
          />
        )}
        {props.onArchive && (
          <button
            aria-label={`Archive ${props.agentName}`}
            onClick={() => props.onArchive?.()}
          />
        )}
        {props.onDelete && (
          <button
            aria-label={`Delete ${props.agentName}`}
            onClick={() => props.onDelete?.()}
          />
        )}
        {props.onNewSection && (
          <button onClick={() => props.onNewSection?.()}>
            Create section for {props.agentName}
          </button>
        )}
      </>
    )
  },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "u1" }),
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useUpdateChatAgent: () => ({ mutate: mocks.updateAgent }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: (config: { onConfirm?: () => unknown }) =>
      mocks.confirm(config),
  }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock("./ThreadRowMenu", async (importOriginal) => {
  const { default: Menu } =
    await importOriginal<typeof import("./ThreadRowMenu")>()
  return {
    default: (props: Parameters<typeof Menu>[0]) =>
      mocks.realThreadMenu ? <Menu {...props} /> : null,
  }
})
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
  presentationalSvg: (svg: string) => svg,
}))

describe("BotSidebar", () => {
  beforeEach(() => {
    resetChatEmotes()
    mocks.sections = []
    mocks.agentsAvailable = false
    mocks.agents = () => [
      agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
      agent("ops", {
        name: "Ops agent",
        threadCount: 4,
        metadata: { description: "Keeps the lights on" },
      }),
      agent("code", {
        name: "Ditto Code",
        metadata: { system: "ditto-code" },
      }),
      agent("claude", {
        kind: "mcp",
        name: "Claude Code",
        metadata: { mcpHarness: { id: "claude-code" } },
      }),
      agent("codex", {
        kind: "mcp",
        name: "Codex",
        metadata: { logoKey: "codex" },
      }),
      agent("telegram-bridge", { kind: "connector", name: "Telegram" }),
    ]
    mocks.realThreadMenu = false
    mocks.editingSession = () => null
    mocks.pending = false
    mocks.error = () => false
    mocks.hasMore = false
    mocks.fetching = () => false
    mocks.counts = null
    mocks.sessions = []
    mocks.locallyArchived.clear()
    mocks.recentSessions = undefined
    mocks.streaming = []
    mocks.activeThreadId = null
    mocks.laneOptions = []
    mocks.historyPhase = () => "settled"
    mocks.historyRetry.mockReset()
    mocks.laneSessions = undefined
    mocks.laneRows = []
    mocks.lanePhase = () => "debounce"
    mocks.laneError = () => false
    mocks.foldThreads = false
    mocks.focusMainInput.mockReset()
    mocks.setMessage.mockReset()
    mocks.sharedAgents = () => []
    mocks.sharedLoading = false
    mocks.unregister.mockReset()
    mocks.graphAlias = "main"
    mocks.graphState = null
    mocks.rowMenuAgents = []
    mocks.sections = []
    resetPixelStage()
    resetChatAppsPrefsForTests()
    setSidebarDrill(null)
    localStorage.removeItem("ditto.v2.agentPane.collapsed")
    vi.clearAllMocks()
  })

  it.each([false, true])(
    "keeps ordinary agent avatar moods scoped and live (mobile=%s)",
    (mobile) => {
      mocks.agents = () => [agent("ops", { kgId: "space-qa" })]
      const { container } = render(() => <BotSidebar mobile={mobile} />)
      const face = () =>
        container
          .querySelector('[data-agent-thread="ops-main"] .pixel-avatar')
          ?.getAttribute("data-pixel-face")
      expect(face()).toBe("calm")

      // Neither another Space nor a side thread may change this agent's face.
      applyChatEmoteEvent("ops-main", "another-space", { mood: "celebrate" })
      applyChatEmoteEvent("ops-side", "space-qa", { mood: "celebrate" })
      flush()
      expect(face()).toBe("calm")

      applyChatEmoteEvent("ops-main", "space-qa", { mood: "celebrate" })
      flush()
      expect(face()).toBe("joy")
      applyChatEmoteEvent("ops-main", "space-qa", { mood: "sleepy" })
      flush()
      expect(face()).toBe("sleepy")
      resetChatEmotes()
      flush()
      expect(face()).toBe("calm")
    }
  )

  it("uses the active Space for a directory agent missing its graph ID", () => {
    mocks.graphState = {
      alias: "work",
      kgID: "work",
      status: "resolved",
      label: "Work",
      canWrite: true,
      ready: true,
    }
    mocks.agents = () => [agent("ops")]
    const { container } = render(() => <BotSidebar />)
    const face = () =>
      container
        .querySelector('[data-agent-thread="ops-main"] .pixel-avatar')
        ?.getAttribute("data-pixel-face")
    applyChatEmoteEvent("ops-main", "", { mood: "sleepy" })
    flush()
    expect.soft(face()).toBe("calm")
    applyChatEmoteEvent("ops-main", "work", { mood: "celebrate" })
    flush()
    expect(face()).toBe("joy")
  })

  it("mounts a first screenful of agent rows at once and the rest a slice per frame", async () => {
    // A few hundred rows built in one task held the composer dead for
    // seconds on a heavy account's first load (DITTO-2237).
    const many = Array.from({ length: 60 }, (_, i) =>
      agent(`agent-${String(i).padStart(2, "0")}`)
    )
    mocks.agents = () => [
      agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
      ...many,
    ]
    render(() => <BotSidebar />)
    const rowNames = () =>
      [...document.querySelectorAll(".bot-list .bot-row__name")].map(
        (el) => el.textContent
      )
    expect(rowNames()).toEqual(many.slice(0, 16).map((a) => a.name))
    const firstRow = document.querySelector(".bot-list .bot-row")

    await vi.waitFor(() => expect(rowNames()).toHaveLength(60))
    // Same order as the directory, and the rows built first were kept.
    expect(rowNames()).toEqual(many.map((a) => a.name))
    expect(document.querySelector(".bot-list .bot-row")).toBe(firstRow)
  })

  describe("on a heavy account (DITTO-2539)", () => {
    // A stand-in IntersectionObserver the test drives: the pane is "near the
    // end of its built rows" only when the test says so.
    let observers: Array<(near: boolean) => void> = []
    const setNear = (near: boolean) => {
      for (const report of observers) report(near)
      flush()
    }
    beforeEach(() => {
      observers = []
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(callback: IntersectionObserverCallback) {
            observers.push((near) =>
              callback(
                [{ isIntersecting: near } as IntersectionObserverEntry],
                this as unknown as IntersectionObserver
              )
            )
          }
          observe() {}
          disconnect() {}
        }
      )
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })
    const useFakeFrameTimers = () =>
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "requestAnimationFrame",
          "cancelAnimationFrame",
        ],
      })
    const many = Array.from({ length: 60 }, (_, i) =>
      agent(`agent-${String(i).padStart(2, "0")}`)
    )
    const rowCount = () =>
      document.querySelectorAll(".bot-list .bot-row__name").length

    it("builds only the first screenful until the reader scrolls near the end", async () => {
      mocks.agents = () => [
        agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
        ...many,
      ]
      useFakeFrameTimers()
      render(() => <BotSidebar />)
      setNear(false)
      await vi.runAllTimersAsync()
      expect(rowCount()).toBe(16)
      vi.useRealTimers()

      setNear(true)
      await vi.waitFor(() => expect(rowCount()).toBe(60))
    })

    it("reads the next directory page only once the reader nears the last built row", async () => {
      mocks.agents = () => [
        agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
        ...many,
      ]
      mocks.hasMore = true
      useFakeFrameTimers()
      render(() => <BotSidebar />)
      setNear(false)
      await vi.runAllTimersAsync()
      expect(mocks.fetchNextPage).not.toHaveBeenCalled()
      vi.useRealTimers()

      setNear(true)
      await vi.waitFor(() => expect(rowCount()).toBe(60))
      await vi.waitFor(() => expect(mocks.fetchNextPage).toHaveBeenCalled())
    })

    it("still reads ahead while the loaded pages cannot fill a first screen", () => {
      mocks.agents = () => [
        agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
        ...many.slice(0, 3),
        agent("telegram-bridge", { kind: "connector", name: "Telegram" }),
      ]
      mocks.hasMore = true
      render(() => <BotSidebar />)
      setNear(false)
      expect(mocks.fetchNextPage).toHaveBeenCalled()
    })

    it("keeps Ditto's row on top of the pane, outside the agent list", () => {
      mocks.agents = () => [
        agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
        ...many,
      ]
      render(() => <BotSidebar />)
      const sticky = document.querySelector(".bot-primary__sticky")
      const card = screen.getByRole("button", { name: "Ditto" })
      expect(sticky?.contains(card)).toBe(true)
      // A direct child of the full-height pane, so the sticky box spans
      // the whole list rather than only Ditto's own recent threads.
      expect(sticky?.parentElement?.classList.contains("bot-sidebar")).toBe(
        true
      )
      const list = screen.getByRole("list", { name: "Agents" })
      expect(
        sticky!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })
  })

  it("keeps agent rows it already built when the directory reorders mid-load", async () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      agent(`agent-${String(i).padStart(2, "0")}`)
    )
    const main = agent("main", {
      kind: "main",
      name: "Main Ditto",
      mainThreadId: "",
    })
    const [order, setOrder] = createSignal(many)
    mocks.agents = () => [main, ...order()]
    render(() => <BotSidebar />)
    const rowFor = (name: string) =>
      [...document.querySelectorAll(".bot-list .bot-row")].find(
        (row) => row.querySelector(".bot-row__name")?.textContent === name
      )
    const built = rowFor("agent-15")
    expect(built).toBeTruthy()
    // The last agent becomes the most active one before its row was built.
    setOrder([many[39], ...many.slice(0, 39)])
    flush()
    expect(rowFor("agent-15")).toBe(built)
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll(".bot-list .bot-row__name")
      ).toHaveLength(40)
    )
    expect(rowFor("agent-15")).toBe(built)
    expect(
      [...document.querySelectorAll(".bot-list .bot-row__name")].map(
        (el) => el.textContent
      )
    ).toEqual(order().map((a) => a.name))
  })

  it("shows an agent created above the built rows without waiting for a scroll", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      agent(`agent-${String(i).padStart(2, "0")}`)
    )
    const main = agent("main", {
      kind: "main",
      name: "Main Ditto",
      mainThreadId: "",
    })
    const [order, setOrder] = createSignal(many)
    mocks.agents = () => [main, ...order()]
    render(() => <BotSidebar />)
    const names = () =>
      [...document.querySelectorAll(".bot-list .bot-row__name")].map(
        (el) => el.textContent
      )
    expect(names()).toEqual(many.slice(0, 16).map((a) => a.name))
    // Creating an agent puts it first while the first screenful is in use.
    setOrder([agent("just-made"), ...many])
    flush()
    expect(names()[0]).toBe("just-made")
    expect(names().slice(1)).toEqual(many.slice(0, 16).map((a) => a.name))
  })

  it("keeps building a slice at a time when a built row moves far down", () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      agent(`agent-${String(i).padStart(3, "0")}`)
    )
    const main = agent("main", {
      kind: "main",
      name: "Main Ditto",
      mainThreadId: "",
    })
    const [order, setOrder] = createSignal(many)
    mocks.agents = () => [main, ...order()]
    render(() => <BotSidebar />)
    const count = () => document.querySelectorAll(".bot-list .bot-row").length
    expect(count()).toBe(16)
    // A built agent goes quiet and sinks below every unbuilt one.
    setOrder([...many.slice(1), many[0]])
    flush()
    expect(count()).toBeLessThanOrEqual(17)
  })

  it("builds at most one stretch row past budget when unbuilt agents move above built ones", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      agent(`agent-${String(i).padStart(2, "0")}`)
    )
    const main = agent("main", {
      kind: "main",
      name: "Main Ditto",
      mainThreadId: "",
    })
    const [order, setOrder] = createSignal(many)
    mocks.agents = () => [main, ...order()]
    render(() => <BotSidebar />)
    const count = () => document.querySelectorAll(".bot-list .bot-row").length
    expect(count()).toBe(16)
    // A refetch puts sixteen unbuilt agents ahead of every built one.
    setOrder([...many.slice(16, 32), ...many.slice(0, 16), ...many.slice(32)])
    flush()
    expect(count()).toBe(17)
  })

  it("shows two agents created one after another without a scroll", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      agent(`agent-${String(i).padStart(2, "0")}`)
    )
    const main = agent("main", {
      kind: "main",
      name: "Main Ditto",
      mainThreadId: "",
    })
    const [order, setOrder] = createSignal(many)
    mocks.agents = () => [main, ...order()]
    render(() => <BotSidebar />)
    const names = () =>
      [...document.querySelectorAll(".bot-list .bot-row__name")].map(
        (el) => el.textContent
      )
    setOrder([agent("first-made"), ...many])
    flush()
    setOrder([agent("second-made"), agent("first-made"), ...many])
    flush()
    expect(names().slice(0, 2)).toEqual(["second-made", "first-made"])
  })

  it("does not bank allowance for created agents that are deleted again", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      agent(`agent-${String(i).padStart(2, "0")}`)
    )
    const main = agent("main", {
      kind: "main",
      name: "Main Ditto",
      mainThreadId: "",
    })
    const [order, setOrder] = createSignal(many)
    mocks.agents = () => [main, ...order()]
    render(() => <BotSidebar />)
    const count = () => document.querySelectorAll(".bot-list .bot-row").length
    expect(count()).toBe(16)
    for (let i = 0; i < 10; i += 1) {
      setOrder([agent(`churn-${i}`), ...many])
      flush()
      setOrder(many)
      flush()
    }
    expect(count()).toBe(16)
    // Unbuilt agents move ahead of the built ones: still one row at most.
    setOrder([...many.slice(16, 40), ...many.slice(0, 16), ...many.slice(40)])
    flush()
    expect(count()).toBe(17)
  })

  it("requests a section and agent placement in one action", () => {
    mocks.agentsAvailable = true
    mocks.createForAgent.mockResolvedValue({
      id: "section-1",
      name: "New section",
      position: 0,
      agentIds: ["ops"],
      threadIds: [],
    })
    render(() => <BotSidebar />)
    fireEvent.click(
      screen.getByRole("button", { name: "Create section for Ops agent" })
    )
    expect(mocks.createForAgent).toHaveBeenCalledWith("New section", "ops")
  })

  it("shows agents and existing chats in their section", () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      {
        id: "s1",
        name: "Work",
        position: 0,
        agentIds: ["ops"],
        threadIds: ["old-chat"],
      },
    ]
    mocks.sessions = [thread("old-chat", { title: "Existing chat" })]
    render(() => <BotSidebar />)
    const section = screen.getByRole("list", { name: "Work" })
    expect(section.textContent).toContain("Ops agent")
    expect(section.textContent).toContain("Existing chat")
    const chat = screen.getByRole("button", { name: "Existing chat" })
    checkReturnedEnter(chat)
    const agent = section.querySelector<HTMLButtonElement>(
      "button[data-agent-thread]"
    )!
    expect(fireEvent.keyDown(agent, { key: "Enter", repeat: true })).toBe(false)
    expect(fireEvent.keyDown(agent, { key: "Enter" })).toBe(true)
    expect(screen.queryByRole("list", { name: "Unassigned" })).toBeNull()
    fireEvent.click(chat)
    expect(mocks.openThread).toHaveBeenCalledWith("old-chat")
  })

  it("keeps saved chats and ungrouped agents when agent sections are unavailable", () => {
    mocks.sections = [
      {
        id: "s1",
        name: "Work",
        position: 0,
        agentIds: [],
        threadIds: ["old-chat"],
      },
    ]
    mocks.sessions = [thread("old-chat", { title: "Existing chat" })]
    render(() => <BotSidebar />)
    expect(screen.getByRole("list", { name: "Work" }).textContent).toContain(
      "Existing chat"
    )
    expect(screen.getByRole("list", { name: "Agents" }).textContent).toContain(
      "Ops agent"
    )
    expect(screen.queryByRole("list", { name: "Unassigned" })).toBeNull()
  })

  it.each(["Filed chat", "Chat"])(
    "opens the desktop section chat menu with Shift+F10 (%s)",
    async (label) => {
      mocks.agentsAvailable = true
      mocks.sections = [
        {
          id: "s1",
          name: "Work",
          position: 0,
          agentIds: [],
          threadIds: ["filed", "unloaded"],
        },
      ]
      mocks.sessions = [thread("filed", { title: "Filed chat" })]
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      const section = within(screen.getByRole("list", { name: "Work" }))
      const row = section.getByRole("button", { name: label })
      row.focus()
      const shortcut = { key: "F10", shiftKey: true }
      fireEvent.keyDown(row, { ...shortcut, ctrlKey: true })
      expect(screen.queryByRole("menu")).toBeNull()
      expect(fireEvent.keyDown(row, shortcut)).toBe(false)
      flush()
      const menu = screen.getByRole("menu", {
        name: label === "Chat" ? "Chat actions" : "Chat actions for Filed chat",
      })
      expect(row).toHaveAttribute("aria-keyshortcuts", "Shift+F10")
      fireEvent.keyDown(menu, { key: "Escape" })
      flush()
      await new Promise(requestAnimationFrame)
      expect(screen.queryByRole("menu")).toBeNull()
      expect(row).toHaveFocus()
      expect(mocks.openThread).not.toHaveBeenCalled()
    }
  )

  it.each(["next", "last", "moved"])(
    "keeps section focus after keyboard archive (%s)",
    async (scenario) => {
      mocks.realThreadMenu = true
      mocks.agentsAvailable = true
      const original = [
        thread("filed", { title: "Filed chat", pinned: true, agentId: "ops" }),
      ]
      if (scenario !== "last")
        original.push(thread("neighbor", { title: "Neighbor" }))
      mocks.sections = [
        {
          id: "s1",
          name: "Work",
          position: 0,
          agentIds: ["ops"],
          threadIds: original.map((row) => row.id),
        },
      ]
      const [rows, setRows] = createSignal(original)
      mocks.recentSessions = rows
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar mobile />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      const section = () => within(screen.getByRole("list", { name: "Work" }))
      const open = () =>
        section().getAllByRole("button", { name: /Filed chat/ })[0]!
      const trigger = open()
      trigger.focus()
      fireEvent.keyDown(trigger, { key: "F10", shiftKey: true })
      flush()
      const menu = await screen.findByRole("menu")
      fireEvent.keyDown(menu, { key: "End" })
      flush()
      fireEvent.keyDown(menu, { key: "Enter" })
      flush()
      await waitFor(() =>
        expect(mocks.toastSuccess).toHaveBeenCalledWith(
          "Chat archived",
          expect.anything()
        )
      )
      await waitFor(() => expect(trigger).toHaveFocus())
      const heading = screen.getByRole("button", { name: "Rename Work" })
      if (scenario === "moved") heading.focus()
      mocks.locallyArchived.add("filed")
      setRows(original.slice(1))
      flush()
      await new Promise(requestAnimationFrame)
      expect(
        scenario === "next"
          ? section().getByRole("button", { name: "Neighbor" })
          : heading
      ).toHaveFocus()
      if (scenario !== "next") return
      const undo = mocks.toastSuccess.mock.calls[0]![1] as {
        action: { onClick: () => void }
      }
      const button = document.createElement("button")
      document.body.append(button)
      button.focus()
      undo.action.onClick()
      button.remove()
      mocks.locallyArchived.clear()
      setRows(original)
      flush()
      await new Promise(requestAnimationFrame)
      expect(open()).toHaveFocus()
    }
  )

  it("hides archived section chats after eviction but keeps unloaded chats and restores on undo", () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      {
        id: "s1",
        name: "Work",
        position: 0,
        agentIds: [],
        threadIds: ["filed", "unloaded", "already-archived"],
      },
    ]
    const filed = thread("filed", { title: "Filed chat" })
    const archived = thread("already-archived", { status: "archived" })
    const [rows, setRows] = createSignal([filed, archived])
    mocks.recentSessions = rows
    render(() => <BotSidebar />)
    const section = () => within(screen.getByRole("list", { name: "Work" }))
    expect(section().getByText("Filed chat")).toBeInTheDocument()
    mocks.locallyArchived.add("filed")
    setRows([archived])
    flush()
    expect(section().getAllByRole("button")).toHaveLength(1)
    fireEvent.click(section().getByRole("button", { name: "Chat" }))
    expect(mocks.openThread).toHaveBeenCalledWith("unloaded")
    // A restored row from a fresh read outranks a previous local archive.
    setRows([filed, archived])
    flush()
    expect(section().getByText("Filed chat")).toBeInTheDocument()
    expect(section().getAllByRole("button")).toHaveLength(2)
  })

  it("shows filed recent chats once while keeping pinned chats under their agent", () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      {
        id: "s1",
        name: "Work",
        position: 0,
        agentIds: ["ops"],
        threadIds: ["filed", "pinned"],
      },
    ]
    const lastActivityAt = new Date().toISOString()
    mocks.sessions = [
      thread("filed", { agentId: "ops", lastActivityAt }),
      thread("pinned", { agentId: "ops", pinned: true, lastActivityAt }),
    ]
    render(() => <BotSidebar />)
    expect(screen.getAllByText("filed")).toHaveLength(1)
    const pinned = screen.getAllByText("pinned")
    expect(pinned).toHaveLength(2)
    for (const title of pinned) {
      expect(title.closest("button")).toHaveAccessibleName(/Pinned/)
    }
    expect(
      screen.getByText("filed").closest("button")
    ).not.toHaveAccessibleName(/Pinned/)
  })

  it.each(["chat", "archived", "mobile"])(
    "marks only the open filed chat current on desktop (%s)",
    (mode) => {
      mocks.agentsAvailable = true
      mocks.sections = [
        {
          id: "s1",
          name: "Work",
          position: 0,
          agentIds: ["ops"],
          threadIds: ["filed", "other"],
        },
      ]
      mocks.sessions = ["filed", "other"].map((id) =>
        thread(id, { agentId: "ops" })
      )
      mocks.activeThreadId = "filed"
      mocks.surface = mode === "archived" ? "archived" : "chat"
      try {
        render(() => <BotSidebar mobile={mode === "mobile"} />)
        const row = screen.getByText("filed").closest("button")
        if (mode === "chat") expect(row).toHaveAttribute("aria-current", "page")
        else expect(row).not.toHaveAttribute("aria-current")
        expect(screen.getByText("other").closest("button")).not.toHaveAttribute(
          "aria-current"
        )
      } finally {
        mocks.surface = "chat"
      }
    }
  )

  it("updates the unread marker for a filed chat when its session loads or changes", () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      {
        id: "s1",
        name: "Work",
        position: 0,
        agentIds: ["ops"],
        threadIds: ["filed"],
      },
    ]
    const [rows, setRows] = createSignal<Session[]>([])
    mocks.recentSessions = rows
    render(() => <BotSidebar />)
    const marker = () => screen.queryByRole("img", { name: "Unread" })
    expect(marker()).toBeNull()
    setRows([thread("filed", { agentId: "ops", unreadMessages: 2 })])
    flush()
    expect(screen.getByText("filed").closest("button")).toContainElement(
      marker()
    )
    setRows([thread("filed", { agentId: "ops" })])
    flush()
    expect(marker()).toBeNull()
  })

  it("fills recent slots after excluding filed chats", () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      {
        id: "s1",
        name: "Work",
        position: 0,
        agentIds: ["ops"],
        threadIds: ["filed-1", "filed-2", "filed-3"],
      },
    ]
    const now = Date.now()
    mocks.sessions = [
      ...["filed-1", "filed-2", "filed-3", "unfiled"].map((id, index) =>
        thread(id, {
          agentId: "ops",
          lastActivityAt: new Date(now - index * 1000).toISOString(),
        })
      ),
    ]
    render(() => <BotSidebar />)
    expect(
      screen.getByRole("list", { name: "Recent Ops agent chats" }).textContent
    ).toContain("unfiled")
  })

  it.each([
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: false, keyCode: 229 },
  ])(
    "keeps the section name editable during IME $key ($keyCode)",
    async (keys) => {
      mocks.agentsAvailable = true
      mocks.sections = [
        { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
      ]
      render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "Rename Work" }))
      flush()
      const field = screen.getByRole("textbox", { name: "Section name" })
      await waitFor(() => expect(field).toHaveFocus())
      fireEvent.input(field, { target: { value: "仕事" } })
      expect(fireEvent.keyDown(field, keys)).toBe(true)
      flush()
      expect(mocks.renameSection).not.toHaveBeenCalled()
      expect(field).toHaveFocus()
      expect(field).toHaveValue("仕事")

      fireEvent.keyDown(field, { key: keys.key })
      flush()
      expect(field).not.toBeInTheDocument()
      if (keys.key === "Enter")
        expect(mocks.renameSection).toHaveBeenCalledWith("s1", "仕事")
      else expect(mocks.renameSection).not.toHaveBeenCalled()
    }
  )

  it("keeps the section name editable on modified or repeated Enter", async () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
    ]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }))
    flush()
    const field = screen.getByRole("textbox", { name: "Section name" })
    await waitFor(() => expect(field).toHaveFocus())
    fireEvent.input(field, { target: { value: "Roadmap" } })
    for (const flag of ["shiftKey", "altKey", "ctrlKey", "metaKey", "repeat"]) {
      expect(fireEvent.keyDown(field, { key: "Enter", [flag]: true })).toBe(
        false
      )
      flush()
      expect(mocks.renameSection).not.toHaveBeenCalled()
      expect(field).toHaveFocus()
      expect(field).toHaveValue("Roadmap")
    }
    fireEvent.keyDown(field, { key: "Enter" })
    flush()
    expect(mocks.renameSection).toHaveBeenCalledWith("s1", "Roadmap")
  })

  it.each(["Work", "Personal"])(
    "returns focus to section rename after Enter with %s",
    async (name) => {
      mocks.agentsAvailable = true
      mocks.sections = [
        {
          id: "s1",
          name: "Work",
          position: 0,
          agentIds: ["ops"],
          threadIds: [],
        },
      ]
      render(() => <BotSidebar />)
      const rename = () => screen.getByRole("button", { name: "Rename Work" })
      fireEvent.click(rename())
      flush()
      const field = screen.getByRole("textbox", { name: "Section name" })
      await waitFor(() => expect(field).toHaveFocus())
      fireEvent.input(field, { target: { value: name } })
      flush()
      fireEvent.keyDown(field, { key: "Enter" })
      flush()
      await Promise.resolve()
      expect(rename()).toHaveFocus()
      expect(mocks.renameSection).toHaveBeenCalledTimes(name === "Work" ? 0 : 1)
      expect(fireEvent.keyDown(rename(), { key: "Enter", repeat: true })).toBe(
        false
      )
      expect(fireEvent.keyDown(rename(), { key: "Enter" })).toBe(true)
    }
  )

  it("restores rename focus on Escape and saves only changed names", async () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      { id: "s1", name: "Work", position: 0, agentIds: ["ops"], threadIds: [] },
    ]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }))
    flush()
    const first = screen.getByRole("textbox", { name: "Section name" })
    fireEvent.input(first, { target: { value: "Discarded" } })
    const drawerKeyDown = vi.fn()
    window.addEventListener("keydown", drawerKeyDown)
    try {
      expect(fireEvent.keyDown(first, { key: "Escape" })).toBe(false)
      expect(drawerKeyDown).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener("keydown", drawerKeyDown)
    }
    flush()
    await Promise.resolve()
    expect(screen.getByRole("button", { name: "Rename Work" })).toHaveFocus()
    expect(mocks.renameSection).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }))
    flush()
    fireEvent.blur(screen.getByRole("textbox", { name: "Section name" }))
    flush()
    expect(mocks.renameSection).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }))
    flush()
    const changed = screen.getByRole("textbox", { name: "Section name" })
    fireEvent.input(changed, { target: { value: "Personal" } })
    flush()
    fireEvent.blur(changed)
    expect(mocks.renameSection).toHaveBeenCalledWith("s1", "Personal")
  })
  afterEach(cleanup)

  it("marks every working agent, including side threads, without marking idle agents", () => {
    mocks.agents = () => [
      agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
      ...["a1", "a2", "a3", "a4", "a5", "idle1", "idle2"].map((id) =>
        agent(id, { name: `Agent ${id}` })
      ),
    ]
    // Five agents busy: three on their main thread, one on a side thread,
    // one through a socket frame on a thread outside the loaded page.
    mocks.sessions = [thread("a4-side", { agentId: "a4" })]
    mocks.streaming = [
      "main",
      "a1-main",
      "a2-main",
      "a3-main",
      "a4-side",
      "a5-main",
    ]
    render(() => <BotSidebar />)
    const working = [
      ...document.querySelectorAll(".agent-avatar[data-working]"),
    ]
    expect(working).toHaveLength(6)
    const animated = document.querySelectorAll(".pixel-avatar--working")
    expect(animated).toHaveLength(6)
    expect(screen.getAllByText("Working")).toHaveLength(6)
    expect(screen.getByLabelText("Agent a4 is thinking…")).toBeInTheDocument()
    // The live mark names who is thinking (DITTO-1996), not "Replying".
    expect(screen.getByLabelText("Ditto is thinking…")).toBeInTheDocument()
    expect(screen.getByLabelText("Agent a1 is thinking…")).toBeInTheDocument()
    expect(screen.queryByLabelText("Replying")).toBeNull()
    const list = screen.getByRole("list", { name: "Agents" })
    for (const id of ["idle1", "idle2"]) {
      const row = [...list.querySelectorAll(".bot-row")].find((el) =>
        el.textContent?.includes(`Agent ${id}`)
      )!
      expect(row.querySelector(".agent-avatar[data-working]")).toBeNull()
      expect(row.querySelector(".pixel-avatar")).not.toBeNull()
    }
  })

  it("lists only Ditto agents, with Ditto as the primary card", () => {
    mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
    render(() => <BotSidebar />)
    expect(screen.getByRole("button", { name: "Ditto" })).toBeVisible()
    const agents = screen.getByRole("list", { name: "Agents" })
    expect(agents.textContent).toContain("Ops agent")
    expect(agents.textContent).toContain("Keeps the lights on")
    // Code, clients and messaging apps stay out of Agents.
    for (const name of ["Ditto Code", "Claude Code", "Codex"])
      expect(agents.textContent).not.toContain(name)
    expect(agents.textContent).not.toContain("Telegram")
    expect(agents.textContent).not.toContain("Main Ditto")
  })

  // DITTO-2191: connected chat apps were reachable only from the launcher,
  // and people looking for their Telegram chats were sent to Settings.
  it("lists connected chat apps in the pane and opens their chats", () => {
    mocks.counts = {
      providers: [
        { provider: "telegram", total: 12, unread: 3 },
        { provider: "slack", total: 4 },
        { provider: "whatsapp", total: 0 },
        { provider: "gmail", total: 9 },
      ],
    }
    render(() => <BotSidebar />)
    const apps = screen.getByRole("list", { name: "Apps" })
    // Always renders compact icon-only tile view (labels hidden).
    expect(apps).toHaveAttribute("data-labels", "hidden")
    const tileKeys = [...apps.querySelectorAll(".bot-app-tile")].map((el) =>
      el.getAttribute("data-app-key")
    )
    // Synced messaging providers and saved coding clients.
    expect(tileKeys).toEqual([
      "provider:telegram",
      "provider:slack",
      "agent:claude",
      "agent:codex",
    ])
    expect(
      screen.getByRole("button", { name: /Telegram, 3 unread messages/ })
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: /Telegram/ }))
    flush()
    expect(
      screen.getByRole("region", { name: "Telegram" }).className
    ).toContain("bot-threads")
    expect(screen.queryByRole("list", { name: "Apps" })).toBeNull()
  })

  // ditto-app#3743: below the agents, an account with dozens of agents had
  // to scroll past all of them to find its Telegram chats.
  it("lists chat apps under Ditto, before the agents", () => {
    mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
    render(() => <BotSidebar />)
    const apps = screen.getByRole("list", { name: "Apps" })
    const agents = screen.getByRole("list", { name: "Agents" })
    const ditto = screen.getByRole("button", { name: "Ditto" })
    expect(
      ditto.compareDocumentPosition(apps) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      apps.compareDocumentPosition(agents) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  // Chat apps share the open agent's selected state, so the active app tile
  // reads immediately as selected.
  it("marks the chat app whose chat is open like an open agent", () => {
    mocks.counts = {
      providers: [
        { provider: "telegram", total: 12 },
        { provider: "slack", total: 4 },
      ],
    }
    mocks.sessions = [thread("tg-chat", { metadata: { provider: "Telegram" } })]
    mocks.activeThreadId = "tg-chat"
    render(() => <BotSidebar />)
    const apps = screen.getByRole("list", { name: "Apps" })
    const telegram = screen.getByRole("button", { name: /Telegram/ })
    const slack = screen.getByRole("button", { name: /Slack/ })
    expect(telegram).toHaveAttribute("aria-current", "page")
    expect(slack).not.toHaveAttribute("aria-current")
    expect(telegram).toHaveClass("bot-app-tile")
    expect(slack).toHaveClass("bot-app-tile")
    expect(
      telegram.querySelector(".app-avatar[data-provider='telegram']")
    ).toHaveAttribute("data-active")
    expect(slack.querySelector(".app-avatar")).not.toHaveAttribute(
      "data-active"
    )
    // Ditto is not also marked: the open chat is Telegram's.
    expect(screen.getByRole("button", { name: "Ditto" })).not.toHaveAttribute(
      "aria-current"
    )
    expect(apps.querySelectorAll("[aria-current]")).toHaveLength(1)
  })

  it("marks no chat app outside a chat or on the phone home", () => {
    mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
    mocks.sessions = [thread("tg-chat", { metadata: { provider: "telegram" } })]
    mocks.activeThreadId = "tg-chat"
    mocks.surface = "settings"
    const first = render(() => <BotSidebar />)
    expect(
      screen.getByRole("button", { name: /Telegram/ })
    ).not.toHaveAttribute("aria-current")
    first.unmount()
    mocks.surface = "chat"
    render(() => <BotSidebar mobile />)
    expect(screen.queryByRole("button", { name: /Telegram/ })).toBeNull()
  })

  it.each([
    { student: true, coach: true, showMain: false },
    { student: true, coach: false, showMain: true },
    { student: false, coach: true, showMain: true },
  ])(
    "matches mobile search Main visibility (student=$student, coach=$coach)",
    ({ student, coach, showMain }) => {
      const kgID = "app_test-course_owner"
      mocks.graphState = {
        alias: "test-org/test-course",
        kgID,
        status: "resolved",
        label: "Test Course",
        canWrite: !student,
        canChat: true,
        role: student ? "student" : "owner",
        isStudent: student,
        ready: true,
      }
      mocks.agents = () => [
        agent("main", { kind: "main", name: "", kgId: kgID }),
        ...(coach
          ? [agent("coach", { name: "Course Coach", kgId: kgID })]
          : []),
      ]
      render(() => <MobileHomeSearch onClose={vi.fn()} />)
      fireEvent.click(screen.getByRole("button", { name: "Agents" }))
      flush()
      expect(!!screen.queryByRole("button", { name: "Ditto" })).toBe(showMain)
      expect(!!screen.queryByRole("button", { name: "Course Coach" })).toBe(
        coach
      )
    }
  )

  it("finds namesakes by their full sidebar labels in mobile search", () => {
    mocks.agents = () => [
      agent("ops", { name: "Research" }),
      agent("plan", { name: "Research", mainThreadId: "planning-chat" }),
    ]
    render(() => <MobileHomeSearch onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: "Agents" }))
    flush()
    const result = (name: string) => screen.queryByRole("button", { name })
    expect(result("Research · ops")).toBeVisible()
    expect(result("Research · plan")).toBeVisible()
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "Research · plan" },
    })
    flush()
    expect(result("Research · ops")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Research · plan" }))
    expect(mocks.openThread).toHaveBeenCalledWith("planning-chat")
  })

  const searchScenarios = [
    "failed",
    "created",
    "dismissed",
    "newer",
    "existing",
    "failure after navigation",
    "success after navigation",
  ] as const
  it.each(searchScenarios)(
    "opens student search results only after resolving the private chat (%s)",
    async (scenario) => {
      const kgID = "app_test-course_owner"
      mocks.graphState = {
        alias: "test-org/test-course",
        kgID,
        status: "resolved",
        label: "Test Course",
        canWrite: false,
        canChat: true,
        role: "student",
        ready: true,
      }
      mocks.agents = () => [
        agent("First", { kgId: kgID }),
        agent("Second", { kgId: kgID }),
      ]
      mocks.sessions = [
        thread("private-b", { agentId: "Second", kgID, visibility: "private" }),
      ]
      const first = Promise.withResolvers<{ ok: Session } | { err: Error }>()
      if (scenario !== "existing")
        vi.mocked(ensureStudentPrivateThread).mockReturnValueOnce(first.promise)
      const close = vi.fn()
      const view = render(() => <MobileHomeSearch onClose={close} />)
      const choose = (name: string) =>
        fireEvent.click(screen.getByRole("button", { name }))
      if (scenario !== "existing") {
        choose("First")
        expect(mocks.openThread).not.toHaveBeenCalled()
        expect(close).not.toHaveBeenCalled()
      }
      if (scenario === "dismissed") view.unmount()
      if (scenario === "existing" || scenario === "newer") choose("Second")
      const navigated =
        scenario === "failure after navigation" ||
        scenario === "success after navigation"
      if (navigated) mocks.activeThreadId = "another-thread"
      const failed =
        scenario === "failed" || scenario === "failure after navigation"
      const err = new Error("Chat unavailable")
      first.resolve(failed ? { err } : { ok: { id: "private-a" } as Session })
      await first.promise
      await Promise.resolve()
      if (failed || navigated || scenario === "dismissed") {
        expect(mocks.openThread).not.toHaveBeenCalled()
        expect(close).not.toHaveBeenCalled()
        if (failed)
          expect(mocks.notifyError).toHaveBeenCalledWith(
            err,
            expect.anything(),
            expect.objectContaining({ where: "Sidebar" })
          )
      } else {
        expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith(
          scenario === "created" ? "private-a" : "private-b"
        )
        expect(close).toHaveBeenCalledOnce()
      }
    }
  )

  const testClient = agent("ai-test", {
    name: "Claude",
    metadata: {
      mcpAutoCreated: true,
      logoKey: "claude",
      sidebarApp: {
        placement: "apps",
        category: "ai",
        slug: "claude",
        logoKey: "claude",
      },
    },
  })

  it("keeps the focused Back control as the Discord directory loads", async () => {
    mocks.counts = { providers: [{ provider: "discord", total: 12 }] }
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ContextMenuProvider>
          <BotSidebar />
        </ContextMenuProvider>
      </QueryClientProvider>
    ))
    const tile = screen.getByRole("button", { name: "Discord" })
    tile.focus()
    fireEvent.click(tile, { detail: 0 })
    flush()
    const back = screen.getByRole("button", { name: "Back to agents" })
    await screen.findByText("Discord directory ready")
    await new Promise(requestAnimationFrame)
    expect(back).toHaveFocus()
    fireEvent.click(back, { detail: 0 })
    flush()
    await new Promise(requestAnimationFrame)
    expect(screen.getByRole("button", { name: "Discord" })).toHaveFocus()
  })

  const checkReturnedEnter = (button: HTMLElement) => {
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(button, held)).toBe(false)
    expect(fireEvent.keyDown(button, { ...held, keyCode: 229 })).toBe(true)
    fireEvent.keyUp(button, { key: "Enter" })
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
  }

  it("keeps app editing stable when Enter is held across Edit and Done", async () => {
    mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
    render(() => <BotSidebar />)
    const button = (name: string) => screen.getByRole("button", { name })
    let current = button("Edit apps")
    current.focus()
    for (const name of ["Done", "Edit apps"]) {
      fireEvent.click(current, { detail: 0 })
      flush()
      await new Promise(requestAnimationFrame)
      current = button(name)
      expect(current).toHaveFocus()
      checkReturnedEnter(current)
    }
  })

  const messagingPaths = ["desktop", "search", "launcher", "pointer", "moved"]
  const clientPaths = ["client desktop", "client search", "client launcher"]
  it.each([...messagingPaths, ...clientPaths])(
    "restores chat app history focus (%s)",
    async (path) => {
      const scenario = path.replace("client ", "")
      const client = path.startsWith("client ")
      if (client) mocks.agents = () => [testClient]
      mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
      const mobile = scenario === "search" || scenario === "launcher"
      const [open, setOpen] = createSignal(mobile)
      render(() => (
        <div
          class={mobile ? "studio-sidebar is-mobile-home" : "studio-sidebar"}
        >
          <button class="mobile-home__search">Dock</button>
          <button class="launcher__trigger">Launcher</button>
          <BotSidebar mobile={mobile} />
          <Show when={open()}>
            {scenario === "search" ? (
              <MobileHomeSearch onClose={() => setOpen(false)} />
            ) : (
              <MobileAppsSheet
                pane={useAgentPaneDirectory()}
                close={() => setOpen(false)}
                onNavigate={vi.fn()}
              >
                {null}
              </MobileAppsSheet>
            )}
          </Show>
        </div>
      ))
      if (scenario === "search") {
        fireEvent.click(screen.getByRole("button", { name: "Apps" }))
        fireEvent.input(screen.getByRole("searchbox"), {
          target: { value: client ? "Claude" : "Telegram" },
        })
        flush()
      }
      const tile = () =>
        screen.getByRole("button", { name: client ? /^Claude/ : /^Telegram/ })
      const activate = (button: HTMLElement) => {
        button.focus()
        fireEvent.click(button, { detail: scenario === "pointer" ? 1 : 0 })
        flush()
        if (scenario === "moved") screen.getByText("Dock").focus()
      }
      activate(tile())
      await new Promise(requestAnimationFrame)
      const back = screen.getByRole("button", { name: "Back to agents" })
      const check = (target: HTMLElement) => {
        if (scenario === "pointer") expect(target).not.toHaveFocus()
        else if (scenario === "moved")
          expect(screen.getByText("Dock")).toHaveFocus()
        else expect.soft(target).toHaveFocus()
      }
      check(back)
      activate(back)
      await new Promise(requestAnimationFrame)
      check(
        mobile
          ? screen.getByText(scenario === "search" ? "Dock" : "Launcher")
          : tile()
      )
      if (scenario === "desktop") checkReturnedEnter(tile())
    }
  )

  it("opens an app's chats at the top of the pane", () => {
    mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
    const scrolled: number[] = []
    render(() => (
      <div
        class="studio-sidebar-scroll"
        ref={(el) =>
          Object.defineProperty(el, "scrollTop", {
            get: () => scrolled.at(-1) ?? 480,
            set: (value: number) => {
              scrolled.push(value)
            },
          })
        }
      >
        <BotSidebar />
      </div>
    ))
    fireEvent.click(screen.getByRole("button", { name: /Telegram/ }))
    flush()
    expect(scrolled).toEqual([0])
  })

  async function openAppsEditor() {
    const close = vi.fn()
    const view = render(() => (
      <MobileAppsSheet
        pane={useAgentPaneDirectory()}
        close={close}
        onNavigate={vi.fn()}
      >
        {null}
      </MobileAppsSheet>
    ))
    const dialog = screen.getByRole("dialog", { name: "Apps and tools" })
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true)
    )
    await fireEvent.click(screen.getByRole("button", { name: "Edit apps" }))
    const done = await screen.findByRole("button", { name: "Done" })
    return { close, done, unmount: view.unmount }
  }

  it.each(["Hide Telegram", "Show Telegram", "Show all"])(
    "restores keyboard focus after %s in the mobile apps editor",
    async (name) => {
      mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
      const { done } = await openAppsEditor()
      if (name !== "Hide Telegram") {
        fireEvent.click(screen.getByRole("button", { name: "Hide Telegram" }), {
          detail: 1,
        })
        flush()
      }
      const action = screen.getByRole("button", { name })
      action.focus()
      fireEvent.click(action, { detail: 0 })
      flush()
      expect(action).not.toBeInTheDocument()
      await new Promise(requestAnimationFrame)
      expect(done).toHaveFocus()
    }
  )

  it.each(["move", "close"])(
    "leaves focus alone after hiding an app when users %s",
    async (next) => {
      mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
      const { unmount } = await openAppsEditor()
      const action = screen.getByRole("button", { name: "Hide Telegram" })
      action.focus()
      fireEvent.click(action, { detail: 0 })
      flush()
      if (next === "close") unmount()
      const target =
        next === "close"
          ? document.body
          : screen.getByRole("button", { name: "Close" })
      target.focus()
      await new Promise(requestAnimationFrame)
      expect(target).toHaveFocus()
    }
  )

  it("exits app editing before closing the mobile apps sheet with Escape", async () => {
    const { close, done } = await openAppsEditor()
    done.focus()
    // A child overlay that has already consumed Escape retains ownership.
    const handled = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    handled.preventDefault()
    fireEvent(done, handled)
    flush()
    expect(done).toHaveFocus()
    expect(close).not.toHaveBeenCalled()
    await fireEvent.keyDown(done, { key: "Escape" })
    flush()
    expect(close).not.toHaveBeenCalled()
    const edit = screen.getByRole("button", { name: "Edit apps" })
    await waitFor(() => expect(edit).toHaveFocus())
    await fireEvent.keyDown(edit, { key: "Escape" })
    expect(close).toHaveBeenCalledOnce()
  })

  it("opens Connect apps from the Apps editor and closes the drawer", async () => {
    const onNavigate = vi.fn()
    render(() => (
      <MobileAppsSheet
        pane={useAgentPaneDirectory()}
        close={() => {}}
        onNavigate={onNavigate}
        onConnect={() => {
          mocks.openSettings("apps")
          onNavigate()
        }}
      >
        {null}
      </MobileAppsSheet>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Edit apps" }))
    flush()
    const connect = screen.getByRole("button", { name: "Connect apps" })
    await fireEvent.pointerDown(connect, { pointerType: "touch" })
    flush()
    expect(connect).toBeVisible()
    await fireEvent.pointerUp(connect, { pointerType: "touch" })
    await fireEvent.click(connect)
    expect(mocks.openSettings).toHaveBeenCalledWith("apps")
    expect(onNavigate).toHaveBeenCalledOnce()
  })
  it("keeps saved client conversations accessible without connected providers", () => {
    render(() => <BotSidebar />)
    expect(screen.getByRole("list", { name: "Apps" })).toHaveTextContent(
      "Claude Code"
    )
  })

  it("lists backend-promoted first-party AI apps alongside Telegram and Slack and drills into their threads", () => {
    const claude = agent("ai-claude", {
      name: "Claude",
      unreadMessages: 2,
      metadata: {
        mcpAutoCreated: true,
        logoKey: "claude",
        mcpHarness: { id: "claude", evidence: "session_connection" },
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "claude",
          logoKey: "claude",
        },
      },
    })
    const codex = agent("ai-codex", {
      name: "Codex",
      metadata: {
        mcpAutoCreated: true,
        logoKey: "codex",
        mcpHarness: { id: "codex", evidence: "initialize" },
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "codex",
          logoKey: "codex",
        },
      },
    })
    const grok = agent("external:grok-1", {
      kind: "mcp",
      name: "Grok",
      metadata: {
        logoKey: "grok",
        mcpHarness: { id: "grok", evidence: "connection" },
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "grok",
          logoKey: "grok",
        },
      },
    })
    mocks.counts = {
      providers: [
        { provider: "telegram", total: 12 },
        { provider: "slack", total: 4 },
      ],
    }
    mocks.agents = () => [
      agent("ops", { name: "Ops agent" }),
      claude,
      codex,
      grok,
    ]
    mocks.sessions = [
      thread("claude-t1", { agentId: "ai-claude", title: "Design review" }),
    ]
    mocks.activeThreadId = "claude-t1"

    render(() => <BotSidebar />)
    const apps = screen.getByRole("list", { name: "Apps" })
    const tileLabels = [...apps.querySelectorAll(".bot-app-tile .sr-only")].map(
      (el) => el.textContent
    )
    expect(tileLabels).toEqual(["Telegram", "Slack", "Claude", "Codex", "Grok"])
    const claudeBtn = screen.getByRole("button", { name: /Claude/ })
    expect(claudeBtn).toHaveAttribute("aria-current", "page")
    expect(
      claudeBtn.querySelector(".app-avatar[data-provider='claude']")
    ).toHaveAttribute("data-active")
    expect(claudeBtn).toHaveAccessibleName(/2 unread messages/)

    // Never listed under "Your agents".
    const agentsList = screen.getByRole("list", { name: "Agents" })
    expect(agentsList.textContent).toContain("Ops agent")
    expect(agentsList.textContent).not.toContain("Claude")
    expect(agentsList.textContent).not.toContain("Codex")
    expect(agentsList.textContent).not.toContain("Grok")

    // Clicking Claude opens its threads in place with its brand avatar header.
    fireEvent.click(claudeBtn)
    flush()
    const drillRegion = screen.getByRole("region", { name: "Claude" })
    expect(drillRegion.className).toContain("bot-threads")
    expect(
      drillRegion.querySelector(".app-avatar[data-provider='claude']")
    ).not.toBeNull()
  })

  // DITTO-2489: Router endpoints (their inference:<slug> session threads
  // are dev work) are listed under Code in the launcher, never as agents.
  it("never lists a Router endpoint as an agent, and titles its drill-in by name", () => {
    const router = agent("external:inference-0b16c0000000", {
      name: "inference:laptop",
      metadata: { inference: { endpointId: "ep-laptop", slug: "laptop" } },
    })
    mocks.agents = () => [
      agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
      agent("ops", { name: "Ops agent" }),
      router,
      agent("code-ep", {
        name: "inference:ditto-code",
        metadata: {
          inference: { endpointId: "ep-code", systemKind: "ditto-code" },
        },
      }),
      agent("legacy-router", {
        kind: "inference_endpoint",
        name: "Coding agent",
      }),
    ]
    render(() => <BotSidebar />)
    const agents = screen.getByRole("list", { name: "Agents" })
    expect(agents.textContent).toContain("Ops agent")
    for (const name of [
      "inference:laptop",
      "laptop",
      "ditto-code",
      "Coding agent",
    ])
      expect(agents.textContent).not.toContain(name)
    setSidebarDrill({ kind: "agent", agent: router })
    flush()
    expect(screen.getByRole("region", { name: "laptop" })).toBeVisible()
  })

  // DITTO-2192: rows MCP auto-save made for itself are never listed as
  // agents, while an agent the person made stays even when it is named after
  // a client and was once stamped with its harness.
  it("lists agents the person made, never MCP auto-save containers", () => {
    mocks.agents = () => [
      agent("main", { kind: "main", name: "Main Ditto", mainThreadId: "" }),
      agent("mine", {
        name: "Claude",
        metadata: { mcpHarness: { id: "claude", evidence: "existing_agent" } },
      }),
      agent("claude-container", {
        name: "Claude container",
        metadata: {
          mcpAutoCreated: true,
          mcpHarness: { id: "claude", evidence: "initialize" },
        },
      }),
      agent("inbox", {
        name: "MCP Inbox",
        metadata: { mcpAutoCreated: true, mcpInbox: true },
      }),
      agent("topic", {
        name: "Garden plans",
        metadata: { mcpAutoCreated: true },
      }),
    ]
    render(() => <BotSidebar />)
    const agents = screen.getByRole("list", { name: "Agents" })
    expect(agents.textContent).toContain("Claude")
    for (const name of ["Claude container", "MCP Inbox", "Garden plans"])
      expect(agents.textContent).not.toContain(name)
  })

  // DITTO-2145: a new account has no Main row until its first message, and
  // the pane showed only "Your agents" and "New agent" until then.
  it("shows Ditto before the first message, by name alone", async () => {
    mocks.agents = () => []
    render(() => <BotSidebar />)
    const ditto = screen.getByRole("button", { name: "Ditto" })
    expect(ditto).toBeVisible()
    expect(ditto.textContent?.trim()).toBe("Ditto")
    expect(document.body.textContent).not.toContain("Your main agent")
    expect(
      screen.getByRole("button", { name: "Actions for Ditto" })
    ).toBeVisible()
    // Main's draft: it writes Main on the first send.
    fireEvent.click(ditto)
    await vi.waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("describes Ditto under its name like the other agents", () => {
    mocks.agents = () => [
      agent("main", {
        kind: "main",
        name: "Main Ditto",
        metadata: { description: "Your everyday helper" },
      }),
    ]
    render(() => <BotSidebar />)
    expect(
      screen.getByRole("button", { name: /^Ditto Your everyday helper/ })
    ).toBeVisible()
  })

  it.each([false, true])(
    "announces loading only while waiting for the first agents (mobile=%s)",
    (mobile) => {
      const [listed, setListed] = createSignal<ChatAgent[]>([])
      mocks.agents = listed
      mocks.pending = true
      render(() => <BotSidebar mobile={mobile} />)
      expect(screen.getByRole("status")).toHaveTextContent("Loading agents…")
      setListed([agent("ops")])
      flush()
      expect(screen.queryByText("Loading agents…")).toBeNull()
    }
  )

  it("shows Ditto while the directory is still loading or failed", () => {
    mocks.agents = () => []
    mocks.pending = true
    const { unmount } = render(() => <BotSidebar />)
    expect(screen.getByRole("button", { name: "Ditto" })).toBeVisible()
    unmount()
    mocks.pending = false
    mocks.error = () => true
    render(() => <BotSidebar />)
    expect(screen.getByRole("button", { name: "Ditto" })).toBeVisible()
    expect(screen.getByRole("status").textContent).toContain(
      "Couldn’t load your agents."
    )
  })

  it("shows one Ditto, the listed one, once the directory has it", () => {
    const [listed, setListed] = createSignal<ChatAgent[]>([])
    mocks.agents = listed
    render(() => <BotSidebar />)
    expect(document.querySelectorAll(".bot-primary__card")).toHaveLength(1)
    setListed([
      agent("main", {
        kind: "main",
        name: "Main Ditto",
        mainThreadId: "",
        unreadMessages: 2,
      }),
    ])
    flush()
    expect(document.querySelectorAll(".bot-primary__card")).toHaveLength(1)
    expect(
      document.querySelector(".bot-primary__card")?.hasAttribute("data-unread")
    ).toBe(true)
  })

  // DITTO-2163: the fallback Ditto's avatar stayed still while its first
  // reply streamed, though the live mark said "Ditto is thinking…".
  it("animates the fallback Ditto while its first reply streams", () => {
    mocks.agents = () => []
    mocks.streaming = ["main"]
    render(() => <BotSidebar />)
    const card = document.querySelector(".bot-primary__card")!
    expect(card.querySelector(".agent-avatar[data-working]")).not.toBeNull()
    expect(screen.getByLabelText("Ditto is thinking…")).toBeInTheDocument()
  })

  it("keeps the fallback Ditto still when only another thread streams", () => {
    mocks.agents = () => []
    mocks.streaming = ["stranger-thread"]
    render(() => <BotSidebar />)
    const card = document.querySelector(".bot-primary__card")!
    expect(card.querySelector(".agent-avatar[data-working]")).toBeNull()
  })

  it("hands the working state to the listed Main once it exists", () => {
    const [listed, setListed] = createSignal<ChatAgent[]>([])
    mocks.agents = listed
    mocks.streaming = ["main"]
    render(() => <BotSidebar />)
    setListed([
      agent("main-uuid", {
        kind: "main",
        name: "Main Ditto",
        mainThreadId: "",
      }),
    ])
    flush()
    const cards = document.querySelectorAll(".bot-primary__card")
    expect(cards).toHaveLength(1)
    expect(cards[0].querySelector(".agent-avatar[data-working]")).not.toBeNull()
  })

  it("shows Ditto in a newly created owned Space before the first message, scoped to that Space", async () => {
    const spaceKg = "app_work_user1"
    const [listed, setListed] = createSignal<ChatAgent[]>([])
    mocks.agents = listed
    mocks.graphAlias = "work"
    mocks.graphState = {
      alias: "work",
      kgID: spaceKg,
      status: "resolved",
      label: "work",
      canWrite: true,
      owned: true,
      mode: "personal",
      ready: true,
    }
    mocks.streaming = [`main:${spaceKg}`]
    render(() => <BotSidebar />)
    const card = document.querySelector(
      ".bot-primary__card"
    ) as HTMLButtonElement
    expect(card).toBeVisible()
    expect(card).toHaveTextContent("Ditto")
    expect(
      screen.getByRole("button", { name: "Actions for Ditto" })
    ).toBeVisible()
    // The fallback Main carries the Space's kgId so Customize appearance writes
    // to this Space's Main instead of Personal Main.
    expect(mocks.rowMenuAgents[0]).toMatchObject({
      id: "main",
      kind: "main",
      kgId: spaceKg,
    })
    // Animates while the Space's first message streams on main:<kgID>.
    expect(card.querySelector(".agent-avatar[data-working]")).not.toBeNull()
    expect(screen.getByLabelText("Ditto is thinking…")).toBeInTheDocument()

    // Clicking opens Main in the Space.
    fireEvent.click(card)
    await vi.waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())

    // Hands off smoothly to the persisted Space Main row with no duplicates.
    setListed([
      agent(`main:${spaceKg}`, {
        kind: "main",
        name: "Work Bot",
        mainThreadId: `main:${spaceKg}`,
        kgId: spaceKg,
      }),
    ])
    flush()
    const cards = document.querySelectorAll(".bot-primary__card")
    expect(cards).toHaveLength(1)
    expect(cards[0]).toHaveTextContent("Work Bot")
    expect(screen.getByRole("list", { name: "Agents" }).textContent).toBe("")
  })

  it("shows Ditto in a company Space before the first message", () => {
    const companyKg = "app_team_owner1"
    mocks.agents = () => []
    mocks.graphAlias = "acme/team"
    mocks.graphState = {
      alias: "acme/team",
      kgID: companyKg,
      status: "resolved",
      label: "Team",
      canWrite: true,
      owned: false,
      mode: "company",
      companyID: "comp-1",
      ready: true,
    }
    render(() => <BotSidebar />)
    expect(screen.getByRole("button", { name: "Ditto" })).toBeVisible()
    expect(mocks.rowMenuAgents[0]).toMatchObject({
      id: "main",
      kind: "main",
      kgId: companyKg,
    })
  })

  it("promotes a legacy Space Main row reported as kind=chat into the primary slot", () => {
    const spaceKg = "app_work_user1"
    mocks.graphAlias = "work"
    mocks.graphState = {
      alias: "work",
      kgID: spaceKg,
      status: "resolved",
      label: "work",
      canWrite: true,
      owned: true,
      mode: "personal",
      ready: true,
    }
    mocks.agents = () => [
      agent(`main:${spaceKg}`, {
        kind: "chat",
        name: "Main Ditto",
        mainThreadId: `main:${spaceKg}`,
        kgId: spaceKg,
      }),
      agent("helper", { name: "Helper", kgId: spaceKg }),
    ]
    render(() => <BotSidebar />)
    expect(document.querySelectorAll(".bot-primary__card")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Ditto" })).toBeVisible()
    const listText = screen.getByRole("list", { name: "Agents" }).textContent
    expect(listText).toContain("Helper")
    expect(listText).not.toContain("Main Ditto")
  })

  it("does not invent a Main for an uninitialized shared or unresolved Space", () => {
    mocks.agents = () => []
    mocks.graphAlias = "shared-space"
    mocks.graphState = {
      alias: "shared-space",
      kgID: "app_shared_someone",
      status: "resolved",
      label: "Shared Space",
      canWrite: false,
      owned: false,
      mode: "shared",
      ready: true,
    }
    const { unmount } = render(() => <BotSidebar />)
    expect(document.querySelector(".bot-primary__card")).toBeNull()
    unmount()

    mocks.graphState = null
    mocks.graphAlias = "team-space"
    render(() => <BotSidebar />)
    expect(document.querySelector(".bot-primary__card")).toBeNull()
  })

  it.each(["removed", "late", "moved", "cancelled", "changed"])(
    "returns to a filtered history after renaming a chat (%s)",
    async (scenario) => {
      const chat = thread("found")
      const [editing, setEditing] = createSignal<Session | null>(null)
      const [rows, setRows] = createSignal([chat])
      mocks.editingSession = editing
      mocks.laneSessions = rows
      mocks.lanePhase = () => "match"
      render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
      flush()
      const search = screen.getByRole("searchbox")
      fireEvent.input(search, { target: { value: "found" } })
      flush()
      const row = screen.getByRole("button", { name: /^found/ })
      row.focus()
      setEditing(chat)
      flush()
      if (scenario === "changed")
        fireEvent.input(search, { target: { value: "other" } })
      if (scenario !== "cancelled" && scenario !== "late") setRows([])
      setEditing(null)
      flush()
      if (scenario === "late") {
        await new Promise(requestAnimationFrame)
        setRows([])
        flush()
      }
      const back = screen.getByRole("button", { name: "Back to agents" })
      if (scenario === "moved") back.focus()
      await new Promise(requestAnimationFrame)
      if (scenario === "cancelled") expect(row).toHaveFocus()
      else if (scenario === "moved") expect(back).toHaveFocus()
      else if (scenario === "changed") expect(document.body).toHaveFocus()
      else expect(search).toHaveFocus()
    }
  )

  it.each([
    ["  mAiN CHAt  ", "empty", 1],
    ["Main", "other", 1],
    ["chat", "duplicate", 1],
    ["Main", "archived", 0],
    ["Main", "error", 0],
    ["unrelated", "empty", 0],
  ] as const)(
    "matches the displayed Main chat label for %s (%s)",
    (query, scenario, count) => {
      const main = thread("ops-main", {
        title: "Ops agent",
        status: scenario === "archived" ? "archived" : "active",
      })
      mocks.lanePhase = () => "settled"
      mocks.laneError = () => scenario === "error"
      mocks.laneSessions = (search) => {
        if (!search) return [thread("unrelated-row"), main]
        if (scenario === "duplicate") return [main]
        if (scenario === "other") return [thread("Maintenance")]
        return []
      }
      render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
      flush()
      fireEvent.input(screen.getByRole("searchbox"), {
        target: { value: query },
      })
      flush()
      expect(
        screen.queryAllByRole("button", { name: /^Main chat/ })
      ).toHaveLength(count)
      expect(screen.queryByText("unrelated-row")).toBeNull()
      if (scenario === "other")
        expect(screen.getByText("Maintenance")).toBeVisible()
      if (count) expect(screen.queryByText("No chats match.")).toBeNull()
    }
  )

  it.each(["pending", "error", "primary error", "unrelated", "partial"])(
    "handles the supplemental Main chat lookup (%s)",
    (scenario) => {
      mocks.lanePhase = () => "settled"
      mocks.historyPhase = () =>
        scenario === "pending" || scenario === "partial" ? "pending" : "error"
      mocks.laneError = () => scenario === "primary error"
      if (scenario === "partial") mocks.laneRows = [thread("Maintenance")]
      render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
      flush()
      const search = screen.getByRole("searchbox")
      fireEvent.input(search, {
        target: { value: scenario === "unrelated" ? "other" : "Main" },
      })
      flush()
      const retry = screen.queryByRole("button", {
        name: "Retry loading chats",
      })
      const skeleton = search
        .closest(".bot-threads")!
        .querySelector(".bot-skeleton")
      if (scenario === "unrelated") {
        expect(screen.getByText("No chats match.")).toBeVisible()
        expect(retry).toBeNull()
        return
      }
      expect(screen.queryByText("No chats match.")).toBeNull()
      if (scenario === "pending") {
        expect(skeleton).toBeInTheDocument()
        return
      }
      expect(skeleton).toBeNull()
      if (scenario === "partial") {
        expect(screen.getByText("Maintenance")).toBeVisible()
        return
      }
      expect(retry).toBeVisible()
      fireEvent.click(retry!)
      expect(mocks.historyRetry).toHaveBeenCalledTimes(
        scenario === "error" ? 1 : 0
      )
      expect(mocks.laneNext).toHaveBeenCalledTimes(
        scenario === "primary error" ? 1 : 0
      )
    }
  )

  it.each(["partial", "more", "main present", "both failed"])(
    "keeps partial Main chat results usable when history fails (%s)",
    (scenario) => {
      mocks.lanePhase = () => (scenario === "more" ? "more" : "settled")
      mocks.historyPhase = () => "error"
      mocks.laneError = () => scenario === "both failed"
      mocks.laneRows = [thread("Maintenance")]
      if (scenario === "main present") mocks.laneRows.push(thread("ops-main"))
      render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
      flush()
      fireEvent.input(screen.getByRole("searchbox"), {
        target: { value: "Main" },
      })
      flush()
      expect(screen.getByText("Maintenance")).toBeVisible()
      const retry = screen.queryByRole("button", {
        name: "Retry loading chats",
      })
      if (scenario === "main present") {
        expect(retry).toBeNull()
        return
      }
      expect(retry).toBeVisible()
      fireEvent.click(retry!)
      expect(mocks.historyRetry).toHaveBeenCalledTimes(
        scenario === "both failed" ? 0 : 1
      )
      if (scenario === "more")
        fireEvent.click(
          screen.getByRole("button", { name: "Load older chats" })
        )
      expect(mocks.laneNext).toHaveBeenCalledTimes(
        scenario === "partial" ? 0 : 1
      )
    }
  )

  it("announces chat loading and search progress without moving focus", () => {
    const [phase, setPhase] = createSignal("pending")
    mocks.lanePhase = phase
    mocks.laneError = () => phase() === "error"
    mocks.laneSessions = () => (phase() === "match" ? [thread("found")] : [])
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    const field = screen.getByRole("searchbox")
    const status = field
      .closest(".bot-threads")!
      .querySelector('[role="status"]')
    expect(status).toBeInTheDocument()
    expect(status).toHaveTextContent("Loading chats…")
    setPhase("settled")
    flush()
    expect(screen.getByText("No other chats yet.")).toBeVisible()
    setPhase("fetching")
    flush()
    expect(screen.getByText("No other chats yet.")).toBeVisible()
    expect(status).toHaveTextContent(/^$/)
    field.focus()
    fireEvent.input(field, { target: { value: "found" } })
    for (const state of ["debounce", "pending", "fetching", "more", "error"]) {
      setPhase(state)
      flush()
      expect(status).toHaveTextContent(
        state === "debounce" || state === "pending" ? "Searching…" : /^$/
      )
      expect(screen.queryByText("No chats match.")).toBeNull()
    }
    expect(
      screen.getByRole("button", { name: "Retry loading chats" })
    ).toBeVisible()
    setPhase("settled")
    flush()
    expect(status).toHaveTextContent("No chats match.")
    expect(status).toBeVisible()
    expect(field).toHaveFocus()
    setPhase("match")
    flush()
    expect(status).toHaveTextContent(/^1 result$/)
    expect(screen.getByRole("button", { name: /^found/ })).toBeVisible()
    expect(field).toHaveFocus()
  })

  it("counts visible chat search results only when settled and qualifies partial pages", () => {
    const [phase, setPhase] = createSignal("settled")
    mocks.lanePhase = phase
    mocks.laneError = () => phase() === "error"
    mocks.laneRows = [
      thread("a"),
      thread("b"),
      thread("archived", { status: "archived" }),
      thread("deleted", { status: "deleted" }),
    ]
    render(() => (
      <AppTranslationProvider>
        <BotSidebar />
      </AppTranslationProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    const field = screen.getByRole("searchbox")
    const status = field
      .closest(".bot-threads")!
      .querySelector('[role="status"]')
    expect(status).toHaveTextContent(/^$/)
    fireEvent.input(field, { target: { value: "chat" } })
    flush()
    expect(status).toHaveTextContent(/^2 results$/)
    setPhase("more")
    flush()
    expect(status).toHaveTextContent(/^2\+ results$/)
    for (const state of ["fetching", "pending", "error"]) {
      setPhase(state)
      flush()
      expect(status).toHaveTextContent(/^$/)
    }
    setPhase("debounce")
    flush()
    expect(status).toHaveTextContent("Searching…")
    setPhase("settled")
    fireEvent.input(field, { target: { value: "  " } })
    flush()
    expect(status).toHaveTextContent(/^$/)
  })

  it("removes stale chats and retry while a history search is debouncing", () => {
    mocks.laneRows = [thread("cached")]
    mocks.laneError = () => true
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    const search = screen.getByRole("searchbox")
    const row = screen.getByRole("button", { name: /^cached/ })
    const retry = screen.getByRole("button", { name: "Retry loading chats" })
    search.focus()
    fireEvent.input(search, { target: { value: "unrelated" } })
    flush()
    expect(row).not.toBeInTheDocument()
    expect(retry).not.toBeInTheDocument()
    expect(search).toHaveFocus()
    expect(screen.queryByText("No chats match.")).toBeNull()
    fireEvent.input(search, { target: { value: "" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^cached/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("cached")
  })

  it("keeps cached history visible and retries only on request", () => {
    mocks.laneRows = [thread("cached")]
    mocks.laneError = () => true
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    expect(screen.getByRole("button", { name: /^cached/ })).toBeVisible()
    expect(mocks.laneNext).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Retry loading chats" }))
    expect(mocks.laneNext).toHaveBeenCalledOnce()
  })

  it.each(["success", "failure", "moved"])(
    "keeps keyboard focus after Load older chats (%s)",
    async (result) => {
      const [phase, setPhase] = createSignal("more")
      mocks.lanePhase = phase
      mocks.laneError = () => phase() === "failure"
      const cached = thread("cached")
      mocks.laneSessions = () =>
        phase() === "success"
          ? [cached, thread("older"), thread("oldest")]
          : [cached]
      const request = Promise.withResolvers<void>()
      mocks.laneNext.mockReturnValueOnce(request.promise)
      render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
      flush()
      const load = screen.getByRole("button", { name: "Load older chats" })
      load.focus()
      fireEvent.click(load, { detail: 0 })
      expect(mocks.laneNext).toHaveBeenCalledOnce()
      const back = screen.getByRole("button", { name: "Back to agents" })
      if (result === "moved") back.focus()
      setPhase(result === "failure" ? "failure" : "success")
      flush()
      expect(load).not.toBeInTheDocument()
      request.resolve()
      await request.promise
      await new Promise(requestAnimationFrame)
      if (result === "moved") expect(back).toHaveFocus()
      else if (result === "failure")
        expect(
          screen.getByRole("button", { name: "Retry loading chats" })
        ).toHaveFocus()
      else {
        const older = screen.getByRole("button", { name: /^older/ })
        expect(older).toHaveFocus()
        expect(fireEvent.keyDown(older, { key: "Enter", repeat: true })).toBe(
          false
        )
        expect(fireEvent.keyDown(older, { key: "Enter" })).toBe(true)
      }
    }
  )

  it.each([
    ...["cached", "empty", "switch", "moved", "inert", "hidden"].map(
      (scenario) => ({ scenario, result: "success" })
    ),
    ...["empty", "switch", "moved", "inert", "hidden"].map((scenario) => ({
      scenario,
      result: "failure",
    })),
  ])(
    "restores only dropped history focus after Retry ($result, $scenario)",
    async ({ scenario, result }) => {
      const [failed, setFailed] = createSignal(true)
      mocks.laneError = failed
      mocks.laneRows =
        result === "failure" || scenario === "empty" ? [] : [thread("cached")]
      const request = Promise.withResolvers<void>()
      mocks.laneNext.mockReturnValueOnce(request.promise)
      render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
      flush()
      const retry = screen.getByRole("button", { name: "Retry loading chats" })
      retry.focus()
      fireEvent.click(retry, { detail: 0 })
      expect(mocks.laneNext).toHaveBeenCalledOnce()
      const back = screen.getByRole("button", { name: "Back to agents" })
      if (scenario === "moved") back.focus()
      if (scenario === "inert" || scenario === "hidden")
        retry.closest("section")!.setAttribute(scenario, "")
      if (scenario === "switch") {
        setSidebarDrill({
          kind: "agent",
          agent: agent("billing", { name: "Billing" }),
        })
        flush()
      }
      setFailed(false)
      flush()
      expect(retry).not.toBeInTheDocument()
      if (result === "failure") {
        setFailed(true)
        flush()
      }
      request.resolve()
      await request.promise
      await new Promise(requestAnimationFrame)
      if (scenario === "empty" && result === "failure")
        expect(
          screen.getByRole("button", { name: "Retry loading chats" })
        ).toHaveFocus()
      else if (scenario === "cached")
        expect(screen.getByRole("button", { name: /^cached/ })).toHaveFocus()
      else if (scenario === "empty" || scenario === "moved")
        expect(back).toHaveFocus()
      else expect(document.body).toHaveFocus()
    }
  )

  it.each([false, true])(
    "keeps the generated suffix outside the truncated agent name (mobile %s)",
    (mobile) => {
      const name = "Research · Development and project operations"
      mocks.agents = () => [agent("ops", { name }), agent("plan", { name })]
      render(() => <BotSidebar mobile={mobile} />)
      for (const id of ["ops", "plan"]) {
        const row = screen.getByRole("button", { name: name + " · " + id })
        expect(row.querySelector(".bot-row__name-base")?.textContent).toBe(name)
        expect(row.querySelector(".bot-row__name-suffix")?.textContent).toBe(
          "· " + id
        )
      }
    }
  )

  it("keeps the All chats suffix outside the truncated agent name", () => {
    const name = "Research · Development and project operations"
    mocks.agents = () => [agent("ops", { name }), agent("plan", { name })]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: name + " · ops chats" }))
    flush()
    const heading = screen.getByRole("heading", { name: name + " · ops" })
    expect(heading.querySelector(".bot-row__name-base")?.textContent).toBe(name)
    expect(heading.querySelector(".bot-row__name-suffix")?.textContent).toBe(
      "· ops"
    )
  })

  it("keeps the Main suffix outside the truncated custom name", () => {
    const name = "Research · Development and project operations"
    mocks.agents = () => [
      agent("main", { kind: "main", name, mainThreadId: "" }),
      agent("ops", { name }),
    ]
    render(() => <BotSidebar />)
    const card = screen.getByRole("button", { name: name + " · main" })
    expect(card.querySelector(".bot-row__name-base")?.textContent).toBe(name)
    expect(card.querySelector(".bot-row__name-suffix")?.textContent).toBe(
      "· main"
    )
  })

  it("keeps namesake phone pins distinguishable below long names", () => {
    const name = "Research · Development and project operations"
    mocks.agents = () => [
      agent("ops", { name, pinned: true }),
      agent("plan", { name, pinned: true }),
    ]
    render(() => <BotSidebar mobile />)
    for (const id of ["ops", "plan"]) {
      const pin = screen.getByRole("button", { name: name + " · " + id })
      expect(pin.querySelector(".home-pin__name-base")?.textContent).toBe(name)
      expect(pin.querySelector(".home-pin__name-suffix")?.textContent).toBe(
        "· " + id
      )
    }
  })

  it.each([false, true])(
    "distinguishes namesake agent actions (mobile %s)",
    (mobile) => {
      const ops = agent("ops", { name: "Research", pinned: true })
      const plan = agent("plan", { name: "Research" })
      mocks.agents = () => [ops, plan]
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar mobile={mobile} />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      const row = screen.getByRole("button", { name: "Research · ops" })
      expect(
        screen.getByRole("button", { name: "Research · plan" })
      ).toBeVisible()
      if (!mobile) {
        expect(
          screen.getByRole("button", {
            name: "Agent actions for Research · ops",
          })
        ).toBeVisible()
      }
      fireEvent.contextMenu(row)
      flush()
      const menu = screen.getByRole("menu", {
        name: "Agent actions for Research · ops",
      })
      expect(menu).toHaveTextContent("Research · ops")
      selectAllChats("Enter")
      expect(
        screen.getByRole("region", { name: "Research · ops" })
      ).toBeVisible()
      expect(
        screen.getByRole("heading", { name: "Research · ops" })
      ).toBeVisible()
      expect(
        screen.getByRole("searchbox", { name: "Search Research · ops chats" })
      ).toBeVisible()
      expect(
        screen.getByRole("button", { name: "Agent actions for Research · ops" })
      ).toBeVisible()
      expect(ops.name).toBe("Research")
    }
  )

  it("loads no thread lane until an agent's history is opened", async () => {
    render(() => <BotSidebar />)
    expect(mocks.laneOptions).toHaveLength(0)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    expect(mocks.laneOptions.filter((lane) => lane.enabled?.())).toHaveLength(1)
    expect(mocks.laneOptions[0]?.agentId?.()).toBe("ops")
    expect(mocks.laneOptions[0]?.enabled?.()).toBe(true)
    expect(
      screen.getByRole("button", { name: "Agent actions for Ops agent" })
    ).toBeVisible()
  })

  it.each(["agent", "app"])(
    "clears mobile %s history search before letting Escape close the drawer",
    (kind) => {
      setSidebarDrill(
        kind === "agent"
          ? { kind: "agent", agent: agent("ops") }
          : { kind: "app", provider: "slack" }
      )
      flush()
      render(() => <BotSidebar mobile />)
      const search = screen.getByRole("searchbox")
      search.focus()
      fireEvent.input(search, { target: { value: "incident" } })
      flush()
      const escape = (options: KeyboardEventInit = {}) =>
        fireEvent.keyDown(search, { key: "Escape", ...options })
      expect(escape({ isComposing: true })).toBe(true)
      expect(search).toHaveValue("incident")
      expect(escape()).toBe(false)
      flush()
      expect(search).toHaveValue("")
      expect(search).toHaveFocus()
      expect(escape({ repeat: true })).toBe(false)
      expect(escape()).toBe(true)
    }
  )

  it("clears a history search on agent switches and keeps it on same-agent refresh", () => {
    // Exercise direct rail snapshots for an agent outside the loaded pages.
    mocks.agents = () => []
    const ops = agent("ops", { name: "Ops" })
    setSidebarDrill({ kind: "agent", agent: ops })
    flush()
    render(() => <BotSidebar />)
    const search = screen.getByRole("searchbox", { name: "Search Ops chats" })
    fireEvent.input(search, { target: { value: "incident" } })
    flush()
    setSidebarDrill({ kind: "agent", agent: { ...ops, name: "Ops renamed" } })
    flush()
    expect(
      screen.getByRole("searchbox", { name: "Search Ops renamed chats" })
    ).toBe(search)
    expect((search as HTMLInputElement).value).toBe("incident")

    setSidebarDrill({
      kind: "agent",
      agent: agent("billing", { name: "Billing" }),
    })
    flush()
    const next = screen.getByRole("searchbox", { name: "Search Billing chats" })
    expect((next as HTMLInputElement).value).toBe("")
    expect(mocks.laneOptions.at(-1)?.agentId?.()).toBe("billing")
  })

  it("opens an agent's main chat, registering it first, and Ditto's", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    await vi.waitFor(() => expect(mocks.openThread).toHaveBeenCalled())
    expect(mocks.register).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ops-main" }),
      [expect.objectContaining({ id: "ops" })]
    )
    expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
  })

  it("starts a desktop conversation before the next animation frame", async () => {
    render(() => <BotSidebar />)
    const ops = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    fireEvent.click(ops)
    await Promise.resolve()
    expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
  })

  it("selects an agent row in the click's own frame, then opens its chat", async () => {
    render(() => <BotSidebar />)
    const ops = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    const ditto = screen.getByRole("button", { name: "Ditto" })
    expect(ditto).toHaveAttribute("aria-current", "page")
    fireEvent.click(ops)
    flush()
    // DITTO-2802: the selection commits with the click; opening the chat
    // (composer, transcript) runs after the click handler.
    expect(ops).toHaveAttribute("aria-current", "page")
    expect(ditto).not.toHaveAttribute("aria-current")
    expect(mocks.openThread).not.toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
    )
    // The guarded navigation kept the reader where they were (this mock never
    // changes the active thread), so the row shows the real selection again.
    flush()
    expect(ops).not.toHaveAttribute("aria-current")
    expect(ditto).toHaveAttribute("aria-current", "page")
  })

  it("opens only the last of two quick agent clicks", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    fireEvent.click(screen.getByRole("button", { name: "Ditto" }))
    await vi.waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("lets a recent chat clicked before navigation commits win over a pending agent open", async () => {
    mocks.sessions = [
      thread("ops-today", {
        agentId: "ops",
        lastActivityAt: new Date(Date.now() - 7_200_000).toISOString(),
      }),
    ]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    fireEvent.click(screen.getByRole("button", { name: /^ops-today/ }))
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("ops-today")
    // The agent open that was waiting to commit never runs: let that
    // frame and the task after it pass.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve, 0))
    )
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("ops-today")
  })

  it("leaves a navigation from elsewhere before navigation commits in place of a pending agent open", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    // Another surface opens before the frame paints (a remote session, the
    // header, a shortcut): none of them go through this pane.
    mocks.surface = "settings"
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve, 0))
      )
      expect(mocks.openThread).not.toHaveBeenCalled()
    } finally {
      mocks.surface = "chat"
    }
  })

  it("runs the latest agent click even after a navigation between two clicks", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    // Something else navigates, then the reader clicks Ditto: that last click
    // came after the navigation and must still open.
    mocks.surface = "settings"
    try {
      fireEvent.click(screen.getByRole("button", { name: "Ditto" }))
      await vi.waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
      expect(mocks.openThread).not.toHaveBeenCalled()
    } finally {
      mocks.surface = "chat"
    }
  })

  it("drops a pending agent open when New agent is chosen before navigation commits", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    expect(mocks.openModal).toHaveBeenCalledWith(10, undefined, "agent")
    // The agent open that was waiting to commit never runs behind the
    // modal: let that frame and the task after it pass.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve, 0))
    )
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("opens Ditto on its conversation's latest messages", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ditto" }))
    // Main's conversation itself: not the empty new-chat screen, not a New
    // Thread draft.
    await vi.waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(mocks.openMainChat).not.toHaveBeenCalled()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
  })

  it("shows only pinned threads and threads active today under their agent", () => {
    const hoursAgo = (hours: number) =>
      new Date(Date.now() - hours * 3_600_000).toISOString()
    mocks.sessions = [
      thread("ops-today", { agentId: "ops", lastActivityAt: hoursAgo(2) }),
      thread("ops-old", { agentId: "ops", lastActivityAt: hoursAgo(72) }),
      thread("ops-pinned", {
        agentId: "ops",
        pinned: true,
        lastActivityAt: hoursAgo(300),
      }),
      thread("ops-main", { agentId: "ops", lastActivityAt: hoursAgo(1) }),
      thread("ditto-today", { agentId: "main", lastActivityAt: hoursAgo(5) }),
      thread("slack-dm", {
        agentId: "ops",
        type: "external",
        lastActivityAt: hoursAgo(1),
      }),
    ]
    render(() => <BotSidebar />)
    const ops = screen.getByRole("list", { name: "Recent Ops agent chats" })
    expect(ops.textContent).toContain("ops-today")
    expect(ops.textContent).toContain("ops-pinned")
    expect(ops.textContent).not.toContain("ops-old")
    // The agent row opens its main chat; connector chats are apps.
    expect(ops.textContent).not.toContain("ops-main")
    expect(ops.textContent).not.toContain("slack-dm")
    const ditto = screen.getByRole("list", { name: "Recent Ditto chats" })
    expect(ditto.textContent).toContain("ditto-today")
    fireEvent.click(screen.getByRole("button", { name: /^ops-today/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("ops-today")
  })

  it("hides only the chats that become pills, with no new threads, when threads are folded", () => {
    const hoursAgo = (hours: number) =>
      new Date(Date.now() - hours * 3_600_000).toISOString()
    mocks.sessions = [
      thread("ops-today", {
        agentId: "ops",
        threadKind: "normal",
        lastActivityAt: hoursAgo(2),
      }),
      thread("ops-pinned", {
        agentId: "ops",
        threadKind: "normal",
        pinned: true,
      }),
      thread("ditto-today", {
        agentId: "main",
        threadKind: "normal",
        lastActivityAt: hoursAgo(5),
      }),
      // Sessions get no pill in the main chat, so they stay listed.
      thread("ditto-mcp", {
        agentId: "main",
        threadKind: "mcp_session",
        lastActivityAt: hoursAgo(1),
      }),
      thread("ops-router", {
        agentId: "ops",
        threadKind: "router_session",
        lastActivityAt: hoursAgo(1),
      }),
    ]
    mocks.foldThreads = true
    render(() => <BotSidebar />)
    expect(screen.queryByRole("button", { name: /^ops-today/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /^ops-pinned/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /^ditto-today/ })).toBeNull()
    const ops = screen.getByRole("list", { name: "Recent Ops agent chats" })
    expect(ops.textContent).toContain("ops-router")
    const ditto = screen.getByRole("list", { name: "Recent Ditto chats" })
    expect(ditto.textContent).toContain("ditto-mcp")
    expect(screen.queryByRole("button", { name: /^New thread in/ })).toBeNull()
    // History stays reachable, for the sessions past the recent limit.
    expect(
      screen.getByRole("button", { name: "Ops agent chats" })
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: /^Ops agent(?! chats)/ })
    ).toBeVisible()
  })

  it("keeps a folded agent's sessions, not its plain chats, in its history", () => {
    mocks.foldThreads = true
    mocks.laneRows = [
      thread("incident-7", { title: "Incident 7", threadKind: "normal" }),
      thread("mcp-run", { title: "MCP run", threadKind: "mcp_session" }),
      thread("router-run", {
        title: "Router run",
        threadKind: "router_session",
      }),
    ]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    expect(screen.queryByRole("button", { name: /^Incident 7/ })).toBeNull()
    expect(screen.getByRole("button", { name: /^MCP run/ })).toBeVisible()
    expect(screen.getByRole("button", { name: /^Router run/ })).toBeVisible()
    expect(screen.getByRole("searchbox")).toBeVisible()
  })

  it("lists a folded section's sessions and holds back its plain chats", () => {
    mocks.foldThreads = true
    mocks.sections = [
      {
        id: "s1",
        name: "Work",
        position: 0,
        threadIds: ["work-chat", "work-mcp", "work-deleted", "not-loaded"],
        agentIds: [],
      },
    ]
    mocks.sessions = [
      thread("work-chat", { agentId: "ops", threadKind: "normal" }),
      thread("work-mcp", { agentId: "ops", threadKind: "mcp_session" }),
      // No pill for a deleted chat, so the sidebar does not hide it as one.
      thread("work-deleted", {
        agentId: "ops",
        threadKind: "normal",
        status: "deleted",
      }),
    ]
    render(() => <BotSidebar />)
    const work = screen.getByRole("list", { name: "Work" })
    expect(work.textContent).toContain("work-mcp")
    expect(work.textContent).toContain("work-deleted")
    expect(work.textContent).not.toContain("work-chat")
    expect(work.textContent).not.toContain("not-loaded")
  })

  it("keeps thread rows and New Thread with threads not folded", () => {
    mocks.sessions = [thread("ops-pinned", { agentId: "ops", pinned: true })]
    render(() => <BotSidebar />)
    expect(
      screen.getByRole("list", { name: "Recent Ops agent chats" })
    ).toBeVisible()
    expect(
      screen.getAllByRole("button", { name: /^New thread in/ }).length
    ).toBeGreaterThan(0)
  })

  it("marks Ditto current on a Main draft, as when Main does not exist yet", () => {
    mocks.surface = "new-chat"
    startNewAgentThread({ agentId: "main", agentName: "Ditto", main: true })
    try {
      render(() => <BotSidebar />)
      expect(screen.getByRole("button", { name: "Ditto" })).toHaveAttribute(
        "aria-current",
        "page"
      )
    } finally {
      clearPendingAgentThread()
      mocks.surface = "chat"
    }
  })

  it("gives agent names the row: no + beside them, no All Ditto chats link", () => {
    render(() => <BotSidebar />)
    // Opening an agent already opens its chat; New Thread and the full
    // history live in the agent's ··· menu.
    expect(
      screen.queryByRole("button", { name: /^New thread with/ })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "All Ditto chats" })).toBeNull()
  })

  const selectAllChats = (activation: "Enter" | " " | "pointer") => {
    const menu = screen.getByRole("menu")
    const all = screen.getByRole("menuitem", { name: "All chats" })
    if (activation === "pointer") fireEvent.click(all, { detail: 1 })
    else {
      for (const _item of screen.getAllByRole("menuitem")) {
        fireEvent.keyDown(menu, { key: "ArrowDown" })
        flush()
        if (menu.getAttribute("aria-activedescendant") === all.id) break
      }
      expect(menu).toHaveAttribute("aria-activedescendant", all.id)
      fireEvent.keyDown(menu, { key: activation })
    }
    flush()
  }

  function renderCollapsedSidebar(inert = false) {
    const [collapsed, setCollapsed] = createSignal(true)
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ContextMenuProvider>
          <ShellNavigationContext
            value={{
              openSidebar: () => setCollapsed(false),
              sidebarOpen: () => !collapsed(),
              openQuickSearch: vi.fn(),
            }}
          >
            <div class="studio-sidebar is-paned">
              <section hidden={collapsed()} inert={collapsed() || inert}>
                <BotSidebar />
              </section>
              <Show when={collapsed()}>
                <StudioRail account={null} settingsNav={() => null} />
              </Show>
            </div>
          </ShellNavigationContext>
        </ContextMenuProvider>
      </QueryClientProvider>
    ))
  }

  it.each(["keyboard", "pointer", "client"])(
    "follows app history from the collapsed rail and back (%s)",
    async (scenario) => {
      mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
      if (scenario === "client") mocks.agents = () => [testClient]
      renderCollapsedSidebar()
      const tile = () =>
        screen.getByRole("button", {
          name: scenario === "client" ? /^Claude/ : /^Telegram/,
        })
      tile().focus()
      fireEvent.click(tile(), { detail: scenario === "pointer" ? 1 : 0 })
      flush()
      await new Promise(requestAnimationFrame)
      const back = screen.getByRole("button", { name: "Back to agents" })
      if (scenario === "pointer") {
        expect(back).not.toHaveFocus()
        return
      }
      expect(back).toHaveFocus()
      fireEvent.click(back, { detail: 0 })
      flush()
      await new Promise(requestAnimationFrame)
      expect(tile()).toHaveFocus()
    }
  )

  it("opens the collapsed agent menu with Shift+F10 and returns focus on Escape", async () => {
    renderCollapsedSidebar()
    const ops = screen.getByRole("button", { name: "Ops agent" })
    ops.focus()
    const shortcut = { key: "F10", shiftKey: true }
    fireEvent.keyDown(ops, { ...shortcut, ctrlKey: true })
    expect(screen.queryByRole("menu")).toBeNull()
    expect(fireEvent.keyDown(ops, shortcut)).toBe(false)
    flush()
    const menu = screen.getByRole("menu", {
      name: "Agent actions for Ops agent",
    })
    expect(ops).toHaveAttribute("aria-keyshortcuts", "Shift+F10")
    fireEvent.keyDown(menu, { key: "Escape" })
    flush()
    await new Promise(requestAnimationFrame)
    expect(screen.queryByRole("menu")).toBeNull()
    expect(ops).toHaveFocus()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it.each(["keyboard", "inert", "pointer"])(
    "follows All chats from the collapsed rail into its own expanded pane (%s)",
    async (scenario) => {
      renderCollapsedSidebar(scenario === "inert")
      const ops = screen.getByRole("button", { name: "Ops agent" })
      ops.focus()
      fireEvent.contextMenu(ops)
      flush()
      selectAllChats(scenario === "pointer" ? "pointer" : "Enter")
      expect(ops).not.toBeInTheDocument()
      const back = screen.getByRole("button", { name: "Back to agents" })
      await new Promise(requestAnimationFrame)
      if (scenario === "keyboard") expect(back).toHaveFocus()
      else expect(document.body).toHaveFocus()
      expect(mocks.openThread).not.toHaveBeenCalled()
    }
  )

  it.each([
    "desktop",
    "phone",
    "pointer",
    "moved",
    "hidden",
    "inert",
    "switched",
    "unmount",
  ])(
    "enters agent history from All chats with keyboard focus (%s)",
    async (scenario) => {
      const phone = scenario === "phone"
      const view = render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar mobile={phone} />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      const ops = screen.getByRole("button", { name: /^Ops agent Keeps/ })
      ops.focus()
      if (phone) fireEvent.keyDown(ops, { key: "F10", shiftKey: true })
      else fireEvent.contextMenu(ops)
      flush()
      selectAllChats(scenario === "pointer" ? "pointer" : phone ? " " : "Enter")
      const back = screen.getByRole("button", { name: "Back to agents" })
      const other = document.createElement("button")
      view.container.append(other)
      if (scenario === "moved") other.focus()
      if (scenario === "hidden" || scenario === "inert")
        view.container.setAttribute(scenario, "")
      if (scenario === "switched") {
        setSidebarDrill({ kind: "agent", agent: agent("another") })
        flush()
      }
      if (scenario === "unmount") view.unmount()
      await new Promise(requestAnimationFrame)
      if (scenario === "desktop" || phone) expect(back).toHaveFocus()
      else if (scenario === "moved") expect(other).toHaveFocus()
      else expect(document.body).toHaveFocus()
      expect(mocks.openThread).not.toHaveBeenCalled()
    }
  )

  it("keeps history open when Enter repeats on Back to agents", () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    const back = screen.getByRole("button", { name: "Back to agents" })
    back.focus()
    checkReturnedEnter(back)
    fireEvent.click(back, { detail: 0 })
    flush()
    expect(back).not.toBeInTheDocument()
  })

  it.each([false, true])(
    "ignores held Enter on Ditto after Back to agents (mobile %s)",
    async (mobile) => {
      const main = agent("main", { kind: "main", name: "" })
      mocks.agents = () => [main, agent("ops", { pinned: true })]
      render(() => <BotSidebar mobile={mobile} />)
      setSidebarDrill({ kind: "agent", agent: main })
      flush()
      const back = screen.getByRole("button", { name: "Back to agents" })
      back.focus()
      fireEvent.click(back, { detail: 0 })
      flush()
      await new Promise(requestAnimationFrame)
      const ditto = screen.getByRole("button", { name: "Ditto" })
      expect(ditto).toHaveFocus()
      checkReturnedEnter(ditto)
      expect(mocks.openThread).not.toHaveBeenCalled()
    }
  )

  it.each([
    "desktop",
    "phone pin",
    "missing",
    "moved",
    "pointer",
    "unmount",
    "inert",
  ])("returns keyboard focus after Back to agents (%s)", async (scenario) => {
    const ops = agent("ops", { name: "Ops agent", pinned: true })
    const [agents, setAgents] = createSignal([
      agent("main", { kind: "main", name: "" }),
      ops,
    ])
    mocks.agents = agents
    const view = render(() => <BotSidebar mobile={scenario === "phone pin"} />)
    if (scenario === "phone pin") setSidebarDrill({ kind: "agent", agent: ops })
    else
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    if (scenario === "missing") setAgents(agents().slice(0, 1))
    const back = screen.getByRole("button", { name: "Back to agents" })
    back.focus()
    fireEvent.click(back, { detail: scenario === "pointer" ? 1 : 0 })
    flush()
    const ditto = screen.getByRole("button", { name: "Ditto" })
    if (scenario === "moved") ditto.focus()
    if (scenario === "unmount") view.unmount()
    if (scenario === "inert") view.container.setAttribute("inert", "")
    await new Promise(requestAnimationFrame)
    if (scenario === "missing" || scenario === "moved")
      expect(ditto).toHaveFocus()
    else if (
      scenario === "pointer" ||
      scenario === "unmount" ||
      scenario === "inert"
    )
      expect(document.body).toHaveFocus()
    else
      expect(screen.getByRole("button", { name: /^Ops agent$/ })).toHaveFocus()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it.each(["chat", "archived"])(
    "marks the active history row current only on the chat surface (%s)",
    (surface) => {
      mocks.activeThreadId = "incident-7"
      mocks.laneRows = [thread("incident-7", { title: "Incident 7" })]
      mocks.surface = surface
      try {
        render(() => <BotSidebar />)
        fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
        flush()
        const row = screen.getByRole("button", { name: /^Incident 7/ })
        if (surface === "chat")
          expect(row).toHaveAttribute("aria-current", "page")
        else expect(row).not.toHaveAttribute("aria-current")
      } finally {
        mocks.surface = "chat"
      }
    }
  )

  it.each(["Recent", "All chats"])(
    "opens the desktop chat context menu with Shift+F10 in %s",
    async (view) => {
      const rows = [
        thread("Incident 7", { agentId: "ops", pinned: true, unread: true }),
      ]
      if (view === "Recent") mocks.sessions = rows
      else mocks.laneSessions = () => rows
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      if (view === "All chats") {
        fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
        flush()
      }
      const row = screen.getByRole("button", { name: /^Incident 7/ })
      row.focus()
      expect(fireEvent.keyDown(row, { key: "F10", shiftKey: true })).toBe(false)
      flush()
      const menu = screen.getByRole("menu", {
        name: "Chat actions for Incident 7",
      })
      expect(
        within(menu).getByRole("menuitem", { name: "Mark as read" })
      ).toBeInTheDocument()
      expect(row).toHaveAttribute("aria-keyshortcuts", "Shift+F10")
      fireEvent.keyDown(menu, { key: "Escape" })
      flush()
      await new Promise(requestAnimationFrame)
      expect(screen.queryByRole("menu")).toBeNull()
      expect(row).toHaveFocus()
      expect(mocks.openThread).not.toHaveBeenCalled()
    }
  )

  it.each(["Recent", "All chats"])("names pinned chats in %s", (view) => {
    const lastActivityAt = new Date().toISOString()
    const rows = [
      thread("Incident 7", { agentId: "ops", pinned: true, lastActivityAt }),
      thread("Incident 8", { agentId: "ops", lastActivityAt }),
    ]
    if (view === "Recent") mocks.sessions = rows
    else mocks.laneSessions = () => rows
    render(() => <BotSidebar />)
    if (view === "All chats") {
      fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
      flush()
    }
    expect(
      screen.getByRole("button", { name: /^Incident 7/ })
    ).toHaveAccessibleName(/Pinned/)
    expect(
      screen.getByRole("button", { name: /^Incident 8/ })
    ).not.toHaveAccessibleName(/Pinned/)
  })

  it("updates the unread marker in All chats even without a pin or timestamp", () => {
    const [unread, setUnread] = createSignal(true)
    mocks.laneSessions = () => [
      thread("Incident 7", { unread: unread(), updatedAt: "" }),
      thread("Incident 8", { unreadMessages: unread() ? 0 : 2 }),
    ]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    const marker = () => screen.getByRole("img", { name: "Unread" })
    expect(
      screen.getByRole("button", { name: /^Incident 7/ })
    ).toContainElement(marker())
    setUnread(false)
    flush()
    expect(
      screen.getByRole("button", { name: /^Incident 8/ })
    ).toContainElement(marker())
  })

  it("opens only one new agent chat while Enter is held in history", () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    const button = screen.getByRole("button", {
      name: "New chat with Ops agent",
    })
    button.focus()
    for (const repeat of [false, true]) {
      if (fireEvent.keyDown(button, { key: "Enter", repeat })) {
        fireEvent.click(button, { detail: 0 })
      }
    }
    expect(mocks.openNewChat).toHaveBeenCalledTimes(1)
    expect(mocks.openNewChat).toHaveBeenCalledWith({
      agentId: "ops",
      agentName: "Ops agent",
    })
  })

  it("refreshes the open history from the agent directory without losing the search", () => {
    const ops = agent("ops", { name: "Ops agent" })
    const [directory, setDirectory] = createSignal([ops])
    mocks.agents = directory
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    const search = screen.getByRole("searchbox")
    fireEvent.input(search, { target: { value: "incident" } })
    flush()
    setDirectory([{ ...ops, name: "Ops revised" }])
    flush()
    expect(screen.getByRole("heading", { name: "Ops revised" })).toBeVisible()
    expect(
      screen.getByRole("searchbox", { name: "Search Ops revised chats" })
    ).toBe(search)
    expect(search).toHaveValue("incident")
    expect(
      screen.getByRole("button", { name: "New chat with Ops revised" })
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Agent actions for Ops revised" })
    ).toBeVisible()
  })

  it("opens a thread from an agent's history and returns to the agents", async () => {
    mocks.laneRows = [thread("incident-7", { title: "Incident 7" })]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Incident 7/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("incident-7")
    fireEvent.click(screen.getByRole("button", { name: "Back to agents" }))
    flush()
    expect(screen.getByRole("list", { name: "Agents" })).toBeVisible()
  })

  it("lets a chat opened from an agent's history before navigation commits win over a pending agent open", async () => {
    mocks.laneRows = [thread("incident-7", { title: "Incident 7" })]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Incident 7/ }))
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("incident-7")
    // The agent open that was waiting to commit never runs: let that
    // frame and the task after it pass.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve, 0))
    )
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("incident-7")
  })

  it("lists a coding client's live remote sessions when the launcher opens it", async () => {
    render(() => <BotSidebar />)
    setSidebarDrill({ kind: "agent", agent: mocks.agents()[3]! })
    flush()
    expect(screen.getByText("remote sessions for claude-code")).toBeVisible()
  })

  it("keeps loading the directory itself when a page has nothing to list, with no Load older button", () => {
    // A real account's first page: only things the pane filters out.
    mocks.agents = () => [
      agent("code", { name: "Ditto Code", metadata: { system: "ditto-code" } }),
      agent("telegram-bridge", { kind: "connector", name: "Telegram" }),
    ]
    mocks.hasMore = true
    render(() => <BotSidebar />)
    flush()
    expect(mocks.fetchNextPage).toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: /Load older/ })).toBeNull()
  })

  it("stops loading the directory by itself once 550 agents are loaded", () => {
    mocks.agents = () =>
      Array.from({ length: 550 }, (_, i) => agent(`agent-${i}`))
    mocks.hasMore = true
    render(() => <BotSidebar />)
    flush()
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
  })

  it("stops paging by itself after a bounded number of requests that add no agents", () => {
    const [busy, setBusy] = createSignal(false)
    mocks.fetching = busy
    mocks.hasMore = true
    mocks.agents = () => [
      agent("code", { name: "Ditto Code", metadata: { system: "ditto-code" } }),
    ]
    render(() => <BotSidebar />)
    for (let i = 0; i < 12; i += 1) {
      flush()
      setBusy(true)
      flush()
      setBusy(false)
      flush()
    }
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(6)
  })

  it("keeps paging past 550 filtered-out rows so Personal Space agents still appear under Your agents", () => {
    const nonListable = Array.from({ length: 550 }, (_, i) =>
      agent(`connector-${i}`, {
        kind: "connector",
        name: `Synced chat ${i}`,
      })
    )
    const [loaded, setLoaded] = createSignal<ChatAgent[]>(nonListable)
    const [busy, setBusy] = createSignal(false)
    mocks.agents = loaded
    mocks.fetching = busy
    mocks.hasMore = true
    mocks.fetchNextPage.mockImplementationOnce(() => {
      setBusy(true)
      setLoaded([
        ...nonListable,
        agent("personal-writer", { name: "Writing Partner" }),
        agent("personal-ops", { name: "Ops Helper" }),
      ])
      mocks.hasMore = false
      setBusy(false)
    })

    render(() => <BotSidebar />)
    flush()

    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(1)
    const list = screen.getByRole("list", { name: "Agents" })
    expect(list.textContent).toContain("Writing Partner")
    expect(list.textContent).toContain("Ops Helper")
    expect(list.textContent).not.toContain("Synced chat 0")
  })

  it("resets the auto-paging request budget when switching back to Personal Space", () => {
    const [loaded, setLoaded] = createSignal<ChatAgent[]>([
      agent("code", { name: "Ditto Code", metadata: { system: "ditto-code" } }),
    ])
    const [busy, setBusy] = createSignal(false)
    mocks.graphState = {
      alias: "company-space",
      kgID: "kg-company",
      status: "resolved",
      label: "Company Space",
      canWrite: true,
      ready: true,
    }
    mocks.agents = loaded
    mocks.fetching = busy
    mocks.hasMore = true
    render(() => <BotSidebar />)
    for (let i = 0; i < 8; i += 1) {
      flush()
      setBusy(true)
      flush()
      setBusy(false)
      flush()
    }
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(6)

    // Switch back to Personal Space: the request budget resets so Personal
    // Space can still page in its agents.
    mocks.fetchNextPage.mockClear()
    mocks.graphState = {
      alias: "main",
      kgID: "",
      status: "main",
      label: "Personal Space",
      canWrite: true,
      owned: true,
      mode: "personal",
      ready: true,
    }
    setLoaded([])
    mocks.fetchNextPage.mockImplementationOnce(() => {
      setLoaded([agent("personal-agent", { name: "Personal Researcher" })])
      mocks.hasMore = false
    })
    flush()

    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("list", { name: "Agents" }).textContent).toContain(
      "Personal Researcher"
    )
  })

  it("falls back to the description when the newest message is blank", () => {
    mocks.agents = () => [
      agent("ops", {
        name: "Ops agent",
        metadata: { description: "Keeps the lights on" },
        lastMessage: {
          at: new Date("2026-10-30T10:00:00Z"),
          threadId: "ops-main",
          text: "   ",
          senderName: "",
          fromSelf: false,
        },
      }),
    ]
    render(() => <BotSidebar />)
    expect(screen.getByText("Keeps the lights on")).toBeVisible()
  })

  it("shows an agent's newest message and unread count from the directory", () => {
    mocks.agents = () => [
      agent("main", {
        kind: "main",
        name: "Main Ditto",
        mainThreadId: "",
        unreadMessages: 120,
      }),
      agent("ops", {
        name: "Ops agent",
        metadata: { description: "Keeps the lights on" },
        unreadChats: 1,
        unreadMessages: 3,
        lastMessage: {
          at: new Date("2026-10-30T10:00:00Z"),
          threadId: "ops-main",
          text: "Deploy finished",
          senderName: "",
          fromSelf: false,
        },
      }),
      agent("one", { name: "One", unreadChats: 1, unreadMessages: 1 }),
      agent("notes", {
        name: "Notes",
        unreadChats: 0,
        unreadMessages: 0,
        lastMessage: {
          at: new Date("2026-10-30T09:00:00Z"),
          threadId: "notes-main",
          text: "remember the milk",
          senderName: "",
          fromSelf: true,
        },
      }),
    ]
    render(() => <BotSidebar />)
    const ops = screen.getByText("Deploy finished").closest("button")!
    // The newest message replaces the description, and the count shows.
    expect(ops.textContent).toContain("Deploy finished")
    expect(ops.textContent).not.toContain("Keeps the lights on")
    expect(ops).toHaveAttribute("data-unread")
    expect(screen.getByLabelText("3 unread messages")).toHaveTextContent("3")
    const notes = screen.getByText("You: remember the milk").closest("button")!
    expect(notes.textContent).toContain("You: remember the milk")
    expect(notes).not.toHaveAttribute("data-unread")
    expect(notes.querySelector(".bot-row__count")).toBeNull()
    expect(screen.getByLabelText("1 unread message")).toHaveTextContent("1")
    expect(screen.getByLabelText("120 unread messages")).toHaveTextContent(
      "99+"
    )
  })

  it("shows a message whose reply was stopped before it had text, as soon as it stops", () => {
    mocks.agents = () => [
      agent("ops", {
        name: "Ops agent",
        lastMessage: {
          at: new Date("2026-10-30T10:00:00Z"),
          threadId: "ops-main",
          text: "Deploy finished",
          senderName: "",
          fromSelf: false,
        },
      }),
    ]
    const scope = pendingCommandScopeKey("u1", "", "ops-main")
    const row = {
      id: "remote-turn-1",
      input: [{ type: "text" as const, content: "Reply only OK" }],
      timestamp: new Date("2026-10-30T10:01:00Z"),
      score: 0,
      vector_distance: 0,
      depth: 0,
    }
    try {
      pendingCommandMessages.set(scope, [{ ...row, output: [] }])
      render(() => <BotSidebar />)
      expect(screen.getByText("Deploy finished")).toBeVisible()
      pendingCommandMessages.set(scope, [
        {
          ...row,
          output: [{ type: "text", content: "_You stopped this response._" }],
        },
      ])
      setPendingCommandRevision((revision) => revision + 1)
      flush()
      expect(screen.getByText("You: Reply only OK")).toBeVisible()
      expect(screen.queryByText("Deploy finished")).toBeNull()
    } finally {
      pendingCommandMessages.delete(scope)
    }
  })

  it("gives phone-home rows a compact time that advances while home stays open", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    try {
      vi.setSystemTime(new Date("2026-10-30T10:00:20Z"))
      mocks.agents = () => [
        agent("ops", {
          name: "Ops agent",
          lastMessage: {
            at: new Date("2026-10-30T10:00:00Z"),
            threadId: "ops-main",
            text: "Deploy finished",
            senderName: "",
            fromSelf: false,
          },
        }),
      ]
      render(() => <BotSidebar mobile />)
      const ops = screen.getByText("Deploy finished").closest("button")!
      expect(ops.querySelector(".bot-row__time")).toHaveTextContent("now")
      // No refetch, no new message: only time passes.
      vi.advanceTimersByTime(5 * 60 * 1000)
      flush()
      expect(ops.querySelector(".bot-row__time")).toHaveTextContent("5m")
    } finally {
      vi.useRealTimers()
    }
  })

  it("renders a phone-home row whose time came back from the persisted cache as a string", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    try {
      vi.setSystemTime(new Date("2026-10-30T10:05:00Z"))
      mocks.agents = () => [
        agent("ops", {
          name: "Ops agent",
          lastMessage: {
            // Restored query data is not re-parsed, so the Date is a string.
            at: "2026-10-30T10:00:00Z" as unknown as Date,
            threadId: "ops-main",
            text: "Deploy finished",
            senderName: "",
            fromSelf: false,
          },
        }),
        agent("quiet", {
          name: "Quiet agent",
          lastMessage: {
            at: "not a date" as unknown as Date,
            threadId: "quiet-main",
            text: "Hello",
            senderName: "",
            fromSelf: false,
          },
        }),
      ]
      render(() => <BotSidebar mobile />)
      const ops = screen.getByText("Deploy finished").closest("button")!
      expect(ops.querySelector(".bot-row__time")).toHaveTextContent("5m")
      const quiet = screen.getByText("Hello").closest("button")!
      expect(quiet.querySelector(".bot-row__time")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps the desktop pane free of row times", () => {
    mocks.agents = () => [
      agent("ops", {
        name: "Ops agent",
        lastMessage: {
          at: new Date("2026-10-30T10:00:00Z"),
          threadId: "ops-main",
          text: "Deploy finished",
          senderName: "",
          fromSelf: false,
        },
      }),
    ]
    render(() => <BotSidebar />)
    expect(document.querySelector(".bot-row__time")).toBeNull()
  })

  it("marks an agent waiting on your approval apart from unread replies", () => {
    mocks.agents = () => [
      agent("main", {
        kind: "main",
        name: "Main Ditto",
        mainThreadId: "",
        pendingApprovals: 1,
      }),
      agent("ops", {
        name: "Ops agent",
        unreadChats: 1,
        unreadMessages: 4,
        pendingApprovals: 3,
      }),
      agent("notes", { name: "Notes", unreadChats: 1, unreadMessages: 2 }),
      agent("quiet", { name: "Quiet", pendingApprovals: 0 }),
    ]
    render(() => <BotSidebar />)
    // Waiting outranks unread: the row says so in words, not a count.
    const ops = screen.getByText("Ops agent").closest("button")!
    expect(ops).toHaveAttribute("data-needs-you")
    expect(
      screen.getByLabelText("Ops agent needs 3 approvals")
    ).toHaveTextContent("Needs you · 3")
    expect(ops.querySelector(".bot-row__count")).toBeNull()
    expect(
      screen.getByLabelText("Ditto needs your approval")
    ).toHaveTextContent("Needs you")
    // A routine reply is still just unread.
    const notes = screen.getByText("Notes").closest("button")!
    expect(notes).not.toHaveAttribute("data-needs-you")
    expect(notes.querySelector(".bot-row__needs-you")).toBeNull()
    expect(screen.getByLabelText("2 unread messages")).toHaveTextContent("2")
    const quiet = screen.getByText("Quiet").closest("button")!
    expect(quiet).not.toHaveAttribute("data-needs-you")
  })

  it("labels older pinned chats as recent rather than today", () => {
    mocks.sessions = [
      thread("ops-pinned", {
        agentId: "ops",
        pinned: true,
        lastActivityAt: "2020-01-01T00:00:00Z",
      }),
    ]
    render(() => <BotSidebar />)
    expect(
      screen.getByRole("button", { name: "Recent Ops agent chats · 1" })
    ).toHaveTextContent("Recent · 1")
  })

  it("suppresses only repeated Enter on the recent chats toggle", () => {
    mocks.sessions = [
      thread("ops-today", {
        agentId: "ops",
        lastActivityAt: new Date().toISOString(),
      }),
    ]
    render(() => <BotSidebar />)
    const toggle = screen.getByRole("button", {
      name: "Recent Ops agent chats · 1",
    })
    expect(fireEvent.keyDown(toggle, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(toggle, { key: "Enter", repeat: true })).toBe(
      false
    )
    expect(fireEvent.keyDown(toggle, { key: " ", repeat: true })).toBe(true)
  })

  it("folds an agent's recent threads and remembers it", () => {
    mocks.sessions = [
      thread("ops-other", { agentId: "ops", pinned: true }),
      thread("ops-today", {
        agentId: "ops",
        lastActivityAt: new Date().toISOString(),
      }),
    ]
    render(() => <BotSidebar />)
    const toggle = screen.getByRole("button", {
      name: "Recent Ops agent chats · 2",
    })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByRole("list", { name: "Recent Ops agent chats" })
    ).toBeVisible()
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).toHaveAccessibleName("Recent Ops agent chats · 2")
    expect(
      screen.queryByRole("list", { name: "Recent Ops agent chats" })
    ).toBeNull()
    cleanup()
    render(() => <BotSidebar />)
    expect(
      screen.queryByRole("list", { name: "Recent Ops agent chats" })
    ).toBeNull()
  })

  it("scopes Archive and later Undo to the agent's original space", async () => {
    const kg = "app_work_user1"
    mocks.graphAlias = "work"
    mocks.graphState = {
      alias: "work",
      kgID: kg,
      status: "resolved",
      label: "work",
      canWrite: true,
      owned: true,
      mode: "personal",
      ready: true,
    }
    mocks.agents = () => [agent("helper", { name: "Helper", kgId: kg })]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Archive Helper" }))
    await Promise.resolve()
    flush()
    expect(mocks.updateAgent).toHaveBeenCalledWith({
      agentId: "helper",
      kg,
      input: { status: "archived" },
    })
    mocks.graphAlias = ""
    mocks.graphState = { ...mocks.graphState, alias: "", kgID: "" }
    const undo = mocks.toastSuccess.mock.calls[0]![1] as {
      action: { onClick: () => void }
    }
    undo.action.onClick()
    await Promise.resolve()
    flush()
    expect(mocks.updateAgent).toHaveBeenLastCalledWith({
      agentId: "helper",
      kg,
      input: { status: "active" },
    })
  })

  it("archives an agent immediately without confirmation, hides it at once, and offers undo", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Archive Ops agent" }))
    await Promise.resolve()
    flush()
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.updateAgent).toHaveBeenCalledWith({
      agentId: "ops",
      input: { status: "archived" },
    })
    expect(
      screen.queryByRole("button", { name: /^Ops agent Keeps/ })
    ).toBeNull()
    const undo = mocks.toastSuccess.mock.calls[0]![1] as {
      action: { onClick: () => void }
    }
    undo.action.onClick()
    await Promise.resolve()
    flush()
    expect(mocks.updateAgent).toHaveBeenLastCalledWith({
      agentId: "ops",
      input: { status: "active" },
    })
    expect(
      screen.getByRole("button", { name: /^Ops agent Keeps/ })
    ).toBeVisible()
    // Ditto, the main agent, cannot be archived.
    expect(screen.queryByRole("button", { name: "Archive Ditto" })).toBeNull()
  })

  it("shows an archived agent again once its chat is restored elsewhere", async () => {
    mocks.agents = () => [
      agent("ops", { name: "Ops agent", mainThreadId: "ops-main" }),
      agent("other", { name: "Other agent", mainThreadId: "other-main" }),
    ]
    render(() => <BotSidebar />)
    for (const name of ["Ops agent", "Other agent"]) {
      fireEvent.click(screen.getByRole("button", { name: `Archive ${name}` }))
      await Promise.resolve()
      flush()
      expect(
        screen.queryByRole("button", { name: `Archive ${name}` })
      ).toBeNull()
    }
    // Unarchive on Archived agents restores the agent's main chat.
    emitAgentRestored("ops-main")
    flush()
    expect(
      screen.getByRole("button", { name: "Archive Ops agent" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Archive Other agent" })
    ).toBeNull()
  })

  describe("focus after archiving an agent", () => {
    const three = () => [
      agent("one", { name: "One" }),
      agent("two", { name: "Two" }),
      agent("three", { name: "Three" }),
    ]
    const button = (name: string) => screen.getByRole("button", { name })
    const row = (name: string) =>
      button(`Agent actions for ${name}`)
        .closest(".bot-row")!
        .querySelector<HTMLElement>("[data-agent-thread]")!
    const archive = async (name: string) => {
      fireEvent.click(button(`Archive ${name}`))
      await Promise.resolve()
      flush()
      expect(
        screen.queryByRole("button", { name: `Archive ${name}` })
      ).toBeNull()
    }

    it.each([
      ["the next agent", "Two", "Three"],
      ["the previous agent after the last one", "Three", "Two"],
    ])("moves to %s", async (_, archived, focused) => {
      mocks.agents = three
      render(() => <BotSidebar />)
      row(archived).focus()
      await archive(archived)
      await waitFor(() => expect(row(focused)).toHaveFocus())
    })

    it("keeps the archived agent's distinguishing label in the undo toast", async () => {
      mocks.agents = () => [
        agent("ops", { name: "Research" }),
        agent("plan", { name: "Research" }),
      ]
      render(() => <BotSidebar />)
      await archive("Research · ops")
      expect(button("Archive Research")).toBeVisible()
      expect(mocks.toastSuccess.mock.calls[0]?.[0]).toBe(
        "Research · ops archived"
      )
    })

    it("keeps the suffix in the undo toast for long matching names", async () => {
      const name = "😀".repeat(65)
      mocks.agents = () => [agent("ops", { name }), agent("plan", { name })]
      render(() => <BotSidebar />)
      await archive(name + " · ops")
      expect(button("Archive " + name)).toBeVisible()
      expect(mocks.toastSuccess.mock.calls[0]?.[0]).toBe(
        "😀".repeat(53) + "… · ops archived"
      )
    })

    it("moves on when the write's response already removed the row", async () => {
      // useUpdateChatAgent patches the cached list before mutate() resolves.
      const [list, setList] = createSignal(three())
      mocks.agents = list
      mocks.updateAgent.mockImplementationOnce(async () => {
        setList(three().filter((row) => row.id !== "two"))
        flush()
        return {}
      })
      render(() => <BotSidebar />)
      row("Two").focus()
      await archive("Two")
      await waitFor(() => expect(row("Three")).toHaveFocus())
    })

    it("drops an agent that was deleted somewhere else, without Undo (DITTO-5442)", async () => {
      mocks.agents = three
      mocks.updateAgent.mockRejectedValueOnce(
        new DittoBackendError({
          status: 410,
          code: "agent_deleted",
          message: "deleted",
        })
      )
      render(() => <BotSidebar />)
      row("Two").focus()
      await archive("Two")
      await waitFor(() => expect(row("Three")).toHaveFocus())
      expect(mocks.dropDeletedChat).toHaveBeenCalledExactlyOnceWith(
        "two-main",
        "agent",
        { kgID: "" }
      )
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
    })

    it("stays put when the person has already moved on", async () => {
      mocks.agents = three
      render(() => <BotSidebar />)
      const elsewhere = row("One")
      elsewhere.focus()
      await archive("Two")
      await new Promise((resolve) => requestAnimationFrame(resolve))
      expect(elsewhere).toHaveFocus()
    })

    it("returns to the agent that Undo brings back", async () => {
      mocks.agents = three
      render(() => <BotSidebar />)
      await archive("Two")
      const undo = mocks.toastSuccess.mock.calls[0]![1] as {
        action: { onClick: () => void }
      }
      undo.action.onClick()
      await Promise.resolve()
      flush()
      await waitFor(() => expect(row("Two")).toHaveFocus())
    })
  })

  it("archives an agent from its All chats page and returns to the list (DITTO-5214)", async () => {
    mocks.agents = () => [
      agent("main", { kind: "main", name: "" }),
      agent("one", { name: "One" }),
      agent("two", { name: "Two" }),
      agent("three", { name: "Three" }),
    ]
    render(() => <BotSidebar />)
    setSidebarDrill({ kind: "agent", agent: mocks.agents()[2]! })
    flush()
    const archive = screen.getByRole("button", { name: "Archive Two" })
    archive.focus()
    fireEvent.click(archive)
    await Promise.resolve()
    flush()
    expect(mocks.updateAgent).toHaveBeenCalledWith({
      agentId: "two",
      input: { status: "archived" },
    })
    expect(screen.queryByRole("button", { name: "Back to agents" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Archive Two" })).toBeNull()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Agent actions for Three" })
      ).toBeVisible()
    )
    await waitFor(() =>
      expect(
        document.activeElement
          ?.closest(".bot-row")
          ?.querySelector("[data-agent-thread]")
      ).toHaveAttribute("data-agent-thread", "three-main")
    )
  })

  describe("Delete agent (DITTO-5295)", () => {
    type Dialog = {
      title: string
      content: string
      onConfirm: () => Promise<void>
      failureMessage: (error: unknown) => string
    }
    const ask = (name: string): Dialog => {
      fireEvent.click(screen.getByRole("button", { name: `Delete ${name}` }))
      return mocks.confirm.mock.calls.at(-1)![0] as unknown as Dialog
    }

    it("keeps long namesakes distinct in the permanent deletion title", () => {
      const name = "Team · " + "😀".repeat(60)
      mocks.agents = () => [agent("ops", { name }), agent("plan", { name })]
      render(() => <BotSidebar />)
      for (const id of ["ops", "plan"]) {
        const { title } = ask(name + " · " + id)
        expect(title).toContain("Team · ")
        expect(title).toContain("… · " + id)
        expect(title).not.toContain("\uFFFD")
      }
      expect(mocks.deleteThread).not.toHaveBeenCalled()
    })

    it("asks first, then deletes in the agent's own Space and hides the row", async () => {
      const kgID = "app_work_user1"
      mocks.agents = () => [agent("one", { name: "One", kgId: kgID })]
      render(() => <BotSidebar />)
      const dialog = ask("One")
      expect(mocks.deleteThread).not.toHaveBeenCalled()
      expect(dialog.content).toContain("can't be undone")
      expect(dialog.content).toContain("archive the agent instead")

      await dialog.onConfirm()
      flush()
      expect(mocks.deleteThread).toHaveBeenCalledWith("one-main", { kgID })
      expect(screen.queryByRole("button", { name: "Delete One" })).toBeNull()
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Agent deleted")
    })

    it("says an agent's other chats are kept", () => {
      mocks.agents = () => [agent("one", { name: "One", threadCount: 3 })]
      render(() => <BotSidebar />)
      expect(ask("One").content).toContain("Its other chats are kept.")
    })

    it("opens Ditto when the deleted agent's chat was open", async () => {
      mocks.agents = () => [agent("one", { name: "One" })]
      mocks.activeThreadId = "one-main"
      mocks.deleteThread.mockImplementationOnce(async () => {
        mocks.activeThreadId = null
      })
      render(() => <BotSidebar />)
      await ask("One").onConfirm()
      flush()
      expect(mocks.openMainAgent).toHaveBeenCalled()
    })

    it("moves focus to the next agent once the dialog closes", async () => {
      mocks.agents = () => [
        agent("one", { name: "One" }),
        agent("two", { name: "Two" }),
      ]
      render(() => <BotSidebar />)
      screen.getByRole("button", { name: "Delete One" }).focus()
      const dialog = ask("One")
      const confirm = document.createElement("button")
      document.body.append(confirm)
      confirm.focus()
      await dialog.onConfirm()
      flush()
      confirm.remove()
      await waitFor(() =>
        expect(
          document.activeElement
            ?.closest(".bot-row")
            ?.querySelector("[data-agent-thread]")
        ).toHaveAttribute("data-agent-thread", "two-main")
      )
    })

    it("closes the agent's All chats page", async () => {
      mocks.agents = () => [agent("one", { name: "One" })]
      render(() => <BotSidebar />)
      setSidebarDrill({ kind: "agent", agent: mocks.agents()[0]! })
      flush()
      await ask("One").onConfirm()
      flush()
      expect(
        screen.queryByRole("button", { name: "Back to agents" })
      ).toBeNull()
    })

    it("keeps the agent and lets the dialog report a failure", async () => {
      mocks.agents = () => [agent("one", { name: "One" })]
      mocks.deleteThread.mockRejectedValueOnce(new Error("offline"))
      render(() => <BotSidebar />)
      const dialog = ask("One")
      await expect(dialog.onConfirm()).rejects.toThrow("offline")
      flush()
      // DITTO-5313: says what failed, and blames the connection only when due.
      expect(dialog.failureMessage(new TypeError("Failed to fetch"))).toBe(
        "Couldn't delete the agent. Check your connection and try again."
      )
      expect(dialog.failureMessage(new Error("Failed to delete thread"))).toBe(
        "Couldn't delete the agent. Try again."
      )
      expect(screen.getByRole("button", { name: "Delete One" })).toBeVisible()
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
    })
  })

  it("stays on All chats when archiving fails", async () => {
    mocks.agents = () => [agent("one", { name: "One" })]
    mocks.updateAgent.mockImplementationOnce(async () => {
      throw new Error("offline")
    })
    render(() => <BotSidebar />)
    setSidebarDrill({ kind: "agent", agent: mocks.agents()[0]! })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Archive One" }))
    await Promise.resolve()
    flush()
    expect(screen.getByRole("button", { name: "Back to agents" })).toBeVisible()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it.each([
    ["the main agent", { kind: "main" as const, name: "Ditto" }],
    [
      "an app",
      {
        name: "Claude",
        metadata: { sidebarApp: { placement: "apps", logoKey: "claude" } },
      },
    ],
  ])("offers no Archive or Delete on All chats for %s", (_, over) => {
    const shown = agent("x", over)
    mocks.agents = () => [shown]
    render(() => <BotSidebar />)
    setSidebarDrill({ kind: "agent", agent: shown })
    flush()
    expect(screen.getByRole("button", { name: "Back to agents" })).toBeVisible()
    expect(screen.queryByRole("button", { name: /^Archive / })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Delete / })).toBeNull()
  })

  it("focuses the section name field every time it opens", async () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
    ]
    render(() => <BotSidebar />)

    for (let time = 0; time < 2; time++) {
      fireEvent.click(screen.getByRole("button", { name: "Rename Work" }))
      flush()
      const field = screen.getByRole("textbox", { name: "Section name" })
      await waitFor(() => expect(field).toHaveFocus())

      fireEvent.keyDown(field, { key: "Escape" })
      flush()
      expect(field).not.toBeInTheDocument()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Rename Work" })
        ).toHaveFocus()
      )
    }
  })

  it.each(["composer", "lost", "unmounted"])(
    "restores focus after delayed section deletion only when needed (%s)",
    async (destination) => {
      mocks.agentsAvailable = true
      mocks.sections = [
        { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
        { id: "s2", name: "Home", position: 1, agentIds: [], threadIds: [] },
      ]
      const [agents, setAgents] = createSignal(mocks.agents())
      mocks.agents = agents
      const removal = Promise.withResolvers<void>()
      mocks.removeSection.mockReturnValueOnce(removal.promise)
      const { unmount } = render(() => (
        <>
          <BotSidebar />
          <textarea aria-label="Composer" />
        </>
      ))
      const remove = screen.getByRole("button", { name: "Delete section Work" })
      const next = screen.getByRole("button", { name: "Rename Home" })
      const focusNext = vi.spyOn(next, "focus")
      const composer = screen.getByLabelText("Composer")
      remove.focus()
      fireEvent.click(remove)
      flush()
      fireEvent.click(remove)
      flush()
      expect(mocks.removeSection).toHaveBeenCalledWith("s1")
      if (destination === "composer") composer.focus()
      if (destination === "unmounted") unmount()
      else {
        // Refresh the directory with Work removed while the request settles.
        mocks.sections = mocks.sections.slice(1)
        setAgents(agents().map((item) => ({ ...item })))
        flush()
        expect(remove).not.toBeInTheDocument()
      }
      removal.resolve()
      await removal.promise
      await Promise.resolve()
      if (destination === "lost") expect(next).toHaveFocus()
      else expect(focusNext).not.toHaveBeenCalled()
      if (destination === "composer") expect(composer).toHaveFocus()
    }
  )

  it.each([
    { mobile: false, name: "Unassigned" },
    { mobile: true, name: "Unassigned" },
    { mobile: false, name: "Agents" },
    { mobile: true, name: "Agents" },
  ])(
    "distinguishes a section named after the built-in $name group (mobile $mobile)",
    ({ mobile, name }) => {
      mocks.agentsAvailable = name === "Unassigned"
      mocks.sections = [
        { id: "s1", name, position: 0, agentIds: [], threadIds: [] },
      ]
      render(() => <BotSidebar mobile={mobile} />)
      const label = `${name} (1 of 2)`
      const custom = screen.getByRole("region", { name: label })
      expect(
        within(custom).getByRole("button", { name: `Rename ${label}` })
      ).toHaveTextContent(name)
      expect(
        within(custom).getByRole("list", { name: label })
      ).toBeInTheDocument()
      const builtin = screen.getByRole("region", { name })
      expect(within(builtin).getByRole("list", { name })).toHaveTextContent(
        "Ops agent"
      )
    }
  )

  it.each([false, true])(
    "distinguishes same-name section actions (mobile %s)",
    (mobile) => {
      mocks.agentsAvailable = true
      mocks.sections = [
        { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
        { id: "s2", name: "Work", position: 1, agentIds: [], threadIds: [] },
        {
          id: "s3",
          name: "Work (1 of 2)",
          position: 2,
          agentIds: [],
          threadIds: [],
        },
      ]
      render(() => <BotSidebar mobile={mobile} />)

      const deletes = screen.getAllByRole("button", {
        name: /^Delete section Work/,
      })
      expect(deletes[0]).toHaveAccessibleName("Delete section Work (1 of 2)")
      expect(deletes[2]).not.toHaveAccessibleName(
        "Delete section Work (1 of 2)"
      )
      const section = screen.getByRole("region", { name: "Work (2 of 2)" })
      const remove = within(section).getByRole("button", {
        name: "Delete section Work (2 of 2)",
      })
      remove.focus()
      fireEvent.click(remove)
      flush()
      expect(remove).toHaveAccessibleName(
        "Confirm delete section Work (2 of 2)"
      )
      expect(screen.getByTestId("bot-section-delete-status")).toHaveTextContent(
        "Confirm delete section Work (2 of 2)"
      )
      fireEvent.keyDown(remove, { key: "Escape" })
      flush()
      expect(remove).toHaveAccessibleName("Delete section Work (2 of 2)")
      const rename = within(section).getByRole("button", {
        name: "Rename Work (2 of 2)",
      })
      expect(rename).toHaveTextContent(/^Work$/)
      fireEvent.click(rename)
      flush()
      expect(screen.getByRole("textbox", { name: "Section name" })).toHaveValue(
        "Work"
      )
    }
  )

  it("uses inline two-step confirmation to delete a sidebar section without a banner", () => {
    vi.useFakeTimers()
    try {
      mocks.agentsAvailable = true
      mocks.sections = [
        { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
      ]
      render(() => <BotSidebar />)

      const removeBtn = screen.getByRole("button", {
        name: "Delete section Work",
      })
      fireEvent.click(removeBtn)
      flush()

      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(mocks.removeSection).not.toHaveBeenCalled()
      expect(removeBtn).toHaveAttribute("data-confirming", "true")
      expect(removeBtn).toHaveAccessibleName("Confirm delete section Work")
      expect(screen.getByTestId("bot-section-delete-status")).toHaveTextContent(
        /Confirm delete section Work/
      )

      // Disarms automatically after 3 seconds.
      vi.advanceTimersByTime(3_000)
      flush()
      expect(removeBtn).not.toHaveAttribute("data-confirming")
      expect(removeBtn).toHaveAccessibleName("Delete section Work")
      expect(screen.getByTestId("bot-section-delete-status")).toHaveTextContent(
        ""
      )

      // Two clicks within the window delete the section directly.
      fireEvent.click(removeBtn)
      flush()
      fireEvent.click(removeBtn)
      flush()
      expect(mocks.removeSection).toHaveBeenCalledWith("s1")
    } finally {
      vi.useRealTimers()
    }
  })

  it("names the list headings by their label alone, without their actions", () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
    ]
    render(() => <BotSidebar />)

    const agents = screen.getByRole("heading", {
      level: 3,
      name: "Your agents",
    })
    expect(agents).toHaveTextContent(/^Your agents$/)
    expect(agents).not.toContainElement(
      screen.getByRole("button", { name: "New agent" })
    )

    const work = screen.getByRole("heading", { level: 4, name: "Work" })
    expect(work).not.toContainElement(
      screen.getByRole("button", { name: "Delete section Work" })
    )
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }))
    flush()
    expect(screen.getByRole("textbox", { name: "Section name" })).toBeVisible()
    expect(work).toHaveAccessibleName("Work")
  })

  it("ignores held Enter on New agent after deleting the last section", async () => {
    mocks.agentsAvailable = true
    mocks.sections = [
      { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
    ]
    const [agents, setAgents] = createSignal(mocks.agents())
    mocks.agents = agents
    render(() => <BotSidebar />)
    const remove = screen.getByRole("button", { name: "Delete section Work" })
    remove.focus()
    fireEvent.click(remove)
    flush()
    fireEvent.click(remove)
    flush()
    expect(mocks.removeSection).toHaveBeenCalledWith("s1")
    mocks.sections = []
    setAgents(agents().map((item) => ({ ...item })))
    flush()
    const button = screen.getByRole("button", { name: "New agent" })
    await waitFor(() => expect(button).toHaveFocus())
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(
      false
    )
    fireEvent.keyUp(button, { key: "Enter" })
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
  })

  it("creates an agent from the list heading", async () => {
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    expect(mocks.openModal).toHaveBeenCalledWith(10, undefined, "agent")
  })

  it.each([false, true])(
    "refocuses Retry when the first directory page fails again (mobile=%s)",
    async (mobile) => {
      const [failed, setFailed] = createSignal(true)
      mocks.error = failed
      mocks.pending = () => !failed()
      mocks.agents = () => []
      const page = Promise.withResolvers<void>()
      mocks.retry.mockReturnValueOnce(page.promise)
      render(() => <BotSidebar mobile={mobile} />)
      const retry = screen.getByRole("button", { name: "Try again" })
      retry.focus()
      fireEvent.click(retry, { detail: 0 })
      setFailed(false)
      flush()
      expect(retry).not.toBeInTheDocument()
      setFailed(true)
      flush()
      page.resolve()
      await page.promise
      await new Promise(requestAnimationFrame)
      const returned = screen.getByRole("button", { name: "Try again" })
      expect(returned).toHaveFocus()
      checkReturnedEnter(returned)
    }
  )

  it.each(["recover", "moved", "navigated", "unmounted", "pointer"])(
    "handles focus after directory retry (%s)",
    async (scenario) => {
      const [failed, setFailed] = createSignal(true)
      mocks.error = failed
      const page = Promise.withResolvers<void>()
      mocks.retry.mockReturnValueOnce(page.promise)
      render(() => <BotSidebar />)
      const retry = screen.getByRole("button", { name: /Try again/ })
      retry.focus()
      fireEvent.click(retry, { detail: scenario === "pointer" ? 1 : 0 })
      const other = screen.getByRole("button", { name: "New agent" })
      if (scenario === "moved") other.focus()
      if (scenario === "navigated") mocks.activeThreadId = "another-thread"
      if (scenario === "unmounted") cleanup()
      setFailed(false)
      flush()
      page.resolve()
      await page.promise
      await new Promise(requestAnimationFrame)
      expect(retry).not.toBeInTheDocument()
      if (scenario === "moved") expect(other).toHaveFocus()
      else if (scenario !== "recover") expect(document.body).toHaveFocus()
      else
        expect(
          screen.getByRole("button", { name: /^Ops agent Keeps/ })
        ).toHaveFocus()
    }
  )

  it("offers retry for a failed directory page without hiding loaded agents", () => {
    mocks.error = () => true
    mocks.hasMore = true
    render(() => <BotSidebar />)
    expect(
      screen.getByRole("button", { name: /^Ops agent Keeps/ })
    ).toBeVisible()
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.retry).toHaveBeenCalledOnce()
  })

  it("keeps settled rows through a refresh and offers retry on failure", async () => {
    const [agents, setAgents] = createSignal(mocks.agents())
    mocks.agents = agents
    render(() => <BotSidebar />)
    const row = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    row.focus()
    setAgents(agents().map((value) => ({ ...value })))
    flush()
    expect(screen.getByRole("button", { name: /^Ops agent Keeps/ })).toBe(row)
    expect(row).toHaveFocus()
    cleanup()

    mocks.agents = () => []
    mocks.error = () => true
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.retry).toHaveBeenCalled()
  })

  it("keeps the selected agent avatar visible for Main Ditto and custom agents", () => {
    claimPixelStage("main")
    render(() => <BotSidebar />)
    const ditto = screen.getByRole("button", { name: "Ditto" })
    const ops = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    expect(ditto).toHaveAttribute("aria-current", "page")
    expect(ditto.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    expect(
      ditto.querySelector(".pixel-avatar--active .pixel-avatar__svg")
    ).not.toBeNull()
    expect(ops).not.toHaveAttribute("aria-current")
    expect(ops.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    cleanup()

    mocks.activeThreadId = "ops-main"
    claimPixelStage("ops")
    render(() => <BotSidebar />)
    const activeOps = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    const inactiveDitto = screen.getByRole("button", { name: "Ditto" })
    expect(activeOps).toHaveAttribute("aria-current", "page")
    expect(
      activeOps.querySelector('[data-testid="sidebar-memory-orb"]')
    ).toBeNull()
    expect(
      activeOps.querySelector(".pixel-avatar--active .pixel-avatar__svg")
    ).not.toBeNull()
    expect(inactiveDitto).not.toHaveAttribute("aria-current")
    expect(
      inactiveDitto.querySelector('[data-testid="sidebar-memory-orb"]')
    ).toBeNull()
  })

  it("begins the Pixel stage switch synchronously on click before navigation and clears it when committed", async () => {
    claimPixelStage("main")
    render(() => <BotSidebar />)

    const ops = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    fireEvent.click(ops)
    flush()

    // On the click frame itself (before navigation fires navigation), the
    // sidebar row is already selected AND the companion stage preview
    // + burrow timestamp are already set so the bottom-right companion starts
    // switching in the same frame.
    expect(ops).toHaveAttribute("aria-current", "page")
    expect(ops.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    expect(
      ops.querySelector(".pixel-avatar--active .pixel-avatar__svg")
    ).not.toBeNull()
    expect(pendingPixelStage()?.agentKey).toBe("ops")
    expect(latestSidebarBurrow()?.agentId).toBe("ops")

    // Wait for the queued navigation to run and clear the preview.
    await vi.waitFor(() => {
      flush()
      expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
      expect(pendingPixelStage()).toBeNull()
    })
  })

  it.each([
    "pin",
    "detached",
    "immediate",
    "key",
    "unpin",
    "pointer",
    "moved",
    "press",
    "inert",
    "hidden",
    "scope",
    "unmount",
  ])(
    "keeps keyboard focus across delayed mobile pin changes (%s)",
    async (scenario) => {
      const pinned = scenario === "unpin"
      const ops = agent("ops", { name: "Ops", pinned })
      const [agents, setAgents] = createSignal([ops])
      mocks.agents = agents
      const view = render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar mobile />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      const button = () =>
        view.container.querySelector<HTMLButtonElement>(
          '[data-agent-thread="ops-main"]'
        )!
      const original = button()
      original.focus()
      fireEvent.keyDown(original, { key: "F10", shiftKey: true })
      flush()
      const menu = screen.getByRole("menu")
      const item = screen.getByRole("menuitem", {
        name: pinned ? "Unpin" : "Pin",
      })
      if (scenario === "pointer") fireEvent.click(item, { detail: 1 })
      else {
        fireEvent.keyDown(menu, { key: "Home" })
        flush()
        fireEvent.keyDown(menu, { key: "ArrowDown" })
        flush()
        expect(menu).toHaveAttribute("aria-activedescendant", item.id)
        if (scenario === "detached") {
          setAgents([])
          flush()
          expect(original.isConnected).toBe(false)
        }
        fireEvent.keyDown(menu, { key: "Enter" })
      }
      flush()
      expect(mocks.updateAgent).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: "ops", input: { pinned: !pinned } })
      )
      if (scenario === "key") fireEvent.keyDown(original, { key: "Tab" })
      if (scenario !== "immediate") await new Promise(requestAnimationFrame)
      const other = document.createElement("button")
      view.container.append(other)
      if (scenario === "moved") other.focus()
      if (scenario === "press") fireEvent.pointerDown(other)
      if (scenario === "hidden" || scenario === "inert")
        view.container.setAttribute(scenario, "")
      if (scenario === "scope")
        mocks.graphState = {
          alias: "work",
          kgID: "work",
          status: "resolved",
          label: "Work",
          canWrite: true,
          ready: true,
        }
      if (scenario === "unmount") view.unmount()
      setAgents([{ ...ops, pinned: !pinned }])
      flush()
      await new Promise(requestAnimationFrame)
      expect(original.isConnected).toBe(false)
      if (
        scenario === "pin" ||
        scenario === "detached" ||
        scenario === "unpin" ||
        scenario === "immediate"
      ) {
        const target = button()
        expect(target).toHaveFocus()
        expect(fireEvent.keyDown(target, { key: "Enter", repeat: true })).toBe(
          false
        )
        fireEvent.keyUp(target, { key: "Enter" })
        expect(fireEvent.keyDown(target, { key: "Enter" })).toBe(true)
      } else if (scenario === "moved") expect(other).toHaveFocus()
      else expect(document.body).toHaveFocus()
    }
  )

  it("opens the menu when a held mobile pin moves, without dragging it", () => {
    vi.useFakeTimers()
    try {
      mocks.agents = () => [
        agent("ops", { name: "Ops", pinned: true }),
        agent("dev", { name: "Dev", pinned: true }),
      ]
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <div class="studio-sidebar-scroll">
              <BotSidebar mobile />
            </div>
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      const names = () =>
        [...document.querySelectorAll(".home-pin__name")].map(
          (el) => el.textContent
        )
      const before = names()
      const pin = screen.getByRole("button", { name: /^Ops/ })
      pin.dispatchEvent(makeTouchPointer("pointerdown"))
      vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
      flush()
      // The menu is up while the finger is still down.
      expect(screen.getByRole("menuitem", { name: "Unpin" })).toBeTruthy()
      window.dispatchEvent(makeTouchPointer("pointermove", { clientX: 260 }))
      window.dispatchEvent(makeTouchPointer("pointerup", { clientX: 260 }))
      flush()
      expect(screen.getByRole("menuitem", { name: "Unpin" })).toBeTruthy()
      expect(names()).toEqual(before)
      expect(mocks.updateAgent).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  describe("reordering mobile pins", () => {
    const names = () =>
      [...document.querySelectorAll(".home-pin__name")].map(
        (el) => el.textContent
      )
    const tile = (id: string) =>
      document.querySelector<HTMLElement>(`[data-pin-id="${id}"]`)!
    const renderPins = (ids: string[]) => {
      mocks.agents = () =>
        ids.map((id) => agent(id, { name: id, pinned: true }))
      return render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar mobile />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
    }
    const openMenu = (id: string) => {
      fireEvent.keyDown(tile(id), { key: "F10", shiftKey: true })
      flush()
    }
    const enter = (id: string) => {
      openMenu(id)
      fireEvent.click(screen.getByRole("menuitem", { name: "Reorder pins" }))
      flush()
    }
    const layOut = (ids: string[]) =>
      ids.forEach((id, i) => {
        tile(id).getBoundingClientRect = () => new DOMRect(i * 100, 0, 100, 100)
      })

    it("offers it only when there are two pins to swap", () => {
      renderPins(["one"])
      openMenu("one")
      expect(screen.getByRole("menuitem", { name: "Unpin" })).toBeTruthy()
      expect(
        screen.queryByRole("menuitem", { name: "Reorder pins" })
      ).toBeNull()
    })

    it("drags a pin, remembers the order and opens no chat or menu", () => {
      const view = renderPins(["one", "two", "three"])
      const [first, , last] = names().slice(1) as string[]
      const start = names().slice(1) as string[]
      enter(first)
      layOut(start)
      tile(first).dispatchEvent(
        makeTouchPointer("pointerdown", { clientX: 50, clientY: 50 })
      )
      window.dispatchEvent(
        makeTouchPointer("pointermove", { clientX: 250, clientY: 50 })
      )
      flush()
      expect(tile(first)).toHaveAttribute("data-dragging")
      expect(tile(last).style.order).toBe("2")
      window.dispatchEvent(
        makeTouchPointer("pointerup", { clientX: 250, clientY: 50 })
      )
      fireEvent.click(tile(first))
      flush()
      const moved = ["Ditto", start[1], start[2], first]
      expect(names()).toEqual(moved)
      expect(screen.queryByRole("menu")).toBeNull()
      expect(mocks.openThread).not.toHaveBeenCalled()
      expect(mocks.updateAgent).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole("button", { name: "Done" }))
      flush()
      expect(screen.queryByRole("button", { name: "Done" })).toBeNull()
      view.unmount()
      renderPins(["one", "two", "three"])
      expect(names()).toEqual(moved)
    })

    it("puts the pin back when the touch is cancelled", () => {
      renderPins(["one", "two"])
      const start = names()
      const first = start[1] as string
      enter(first)
      layOut(start.slice(1) as string[])
      tile(first).dispatchEvent(
        makeTouchPointer("pointerdown", { clientX: 50, clientY: 50 })
      )
      window.dispatchEvent(
        makeTouchPointer("pointermove", { clientX: 150, clientY: 50 })
      )
      window.dispatchEvent(makeTouchPointer("pointercancel"))
      flush()
      expect(tile(first)).not.toHaveAttribute("data-dragging")
      expect(names()).toEqual(start)
    })

    it("moves a pin with the arrow keys, keeps focus and leaves on Escape", () => {
      renderPins(["one", "two"])
      const [, first, second] = names() as string[]
      enter(first)
      tile(first).focus()
      fireEvent.keyDown(tile(first), { key: "ArrowRight" })
      flush()
      expect(names()).toEqual(["Ditto", second, first])
      expect(tile(first)).toHaveFocus()
      expect(tile(first)).toHaveAccessibleName(`Reorder ${first}`)
      fireEvent.keyDown(tile(first), { key: "Escape" })
      flush()
      expect(screen.queryByRole("button", { name: "Done" })).toBeNull()
    })
  })

  it("puts Ditto first and shows pinned agents only once on mobile", () => {
    mocks.agents = () => [
      agent("ops", { name: "Ops", pinned: true }),
      agent("free", { name: "Free" }),
    ]
    mocks.counts = { providers: [{ provider: "telegram", total: 2 }] }
    render(() => <BotSidebar mobile />)
    expect(
      [...document.querySelectorAll(".home-pin__name")].map(
        (el) => el.textContent
      )
    ).toEqual(["Ditto", "Ops"])
    expect(document.querySelectorAll(".bot-row__open")).toHaveLength(1)
    expect(document.querySelector(".bot-app-tile")).toBeNull()
  })

  it("names working mobile pins without losing approval priority or marking idle agents", () => {
    mocks.agents = () => [
      agent("ops", {
        name: "Ops",
        pinned: true,
        pendingApprovals: 2,
        unreadMessages: 3,
      }),
      agent("idle", { name: "Idle", pinned: true, unreadMessages: 1 }),
    ]
    mocks.sessions = [thread("ops-side", { agentId: "ops" })]
    mocks.streaming = ["main", "ops-side"]
    render(() => <BotSidebar mobile />)

    const main = screen.getByRole("button", { name: /^Ditto/ })
    const ops = screen.getByRole("button", { name: /^Ops/ })
    const idle = screen.getByRole("button", { name: /^Idle/ })
    expect(ops).toHaveAccessibleName(/needs 2 approvals/)
    expect(ops).not.toHaveAccessibleName(/unread/)
    expect(idle).toHaveAccessibleName(/1 unread message/)
    expect(idle).not.toHaveAccessibleName(/Working/)
    expect(main).toHaveAccessibleName(/Ditto.*Working/)
    expect(ops).toHaveAccessibleName(/Ops.*Working/)
  })

  it("leaves no agent selected or departed into the MemoryOrb on mobile home", async () => {
    // Fresh mobile launch: Main Ditto is staged underneath the full-screen
    // mobile inbox, yet no agent row should be selected or show the MemoryOrb.
    claimPixelStage("main")
    mocks.sessions = [
      thread("ops-today", {
        agentId: "ops",
        lastActivityAt: new Date(Date.now() - 3_600_000).toISOString(),
      }),
    ]
    render(() => <BotSidebar mobile />)

    const ditto = screen.getByRole("button", { name: "Ditto" })
    const ops = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    expect(ditto).not.toHaveAttribute("aria-current")
    expect(ops).not.toHaveAttribute("aria-current")
    expect(ditto.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    expect(ditto.querySelector(".pixel-avatar--departed")).toBeNull()
    expect(ditto.querySelector(".pixel-avatar--active")).toBeNull()
    expect(ditto.querySelector(".pixel-avatar")).not.toBeNull()
    expect(ops.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()

    // Tapping an agent from mobile home still opens it without flashing a
    // selected highlight or MemoryOrb on the inbox row.
    fireEvent.click(ops)
    flush()
    expect(ops).not.toHaveAttribute("aria-current")
    expect(ops.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    expect(pendingPixelStage()?.agentKey).toBe("ops")
    await vi.waitFor(() => {
      flush()
      expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
      expect(pendingPixelStage()).toBeNull()
    })
    cleanup()

    // Returning to mobile home after chatting with a custom agent or recent
    // thread also leaves every row unselected with its Pixel avatar visible.
    mocks.activeThreadId = "ops-main"
    claimPixelStage("ops")
    render(() => <BotSidebar mobile />)
    const returnedOps = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    const returnedDitto = screen.getByRole("button", { name: "Ditto" })
    expect(returnedOps).not.toHaveAttribute("aria-current")
    expect(returnedDitto).not.toHaveAttribute("aria-current")
    expect(
      returnedOps.querySelector('[data-testid="sidebar-memory-orb"]')
    ).toBeNull()
    expect(returnedOps.querySelector(".pixel-avatar--departed")).toBeNull()
    expect(returnedOps.querySelector(".pixel-avatar")).not.toBeNull()
    cleanup()

    mocks.activeThreadId = "ops-today"
    mocks.laneRows = [thread("ops-today", { title: "Ops today" })]
    render(() => <BotSidebar mobile />)
    expect(
      screen.getByRole("button", { name: /^ops-today/ })
    ).not.toHaveAttribute("aria-current")
    setSidebarDrill({ kind: "agent", agent: mocks.agents()[1]! })
    flush()
    expect(
      screen.getByRole("button", { name: /Ops today/ })
    ).not.toHaveAttribute("aria-current")
  })

  it.each([
    ["Ditto", "Actions for Ditto"],
    ["Coach", "Agent actions for Coach"],
  ])(
    "opens the expanded desktop %s menu with Shift+F10",
    async (name, title) => {
      mocks.agents = () => [agent("coach", { name: "Coach" })]
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      const row = screen.getByRole("button", { name })
      row.focus()
      const shortcut = { key: "F10", shiftKey: true }
      fireEvent.keyDown(row, { ...shortcut, ctrlKey: true })
      expect(screen.queryByRole("menu")).toBeNull()
      expect(fireEvent.keyDown(row, shortcut)).toBe(false)
      flush()
      const menu = screen.getByRole("menu", { name: title })
      expect(row).toHaveAttribute("aria-keyshortcuts", "Shift+F10")
      fireEvent.keyDown(menu, { key: "Escape" })
      flush()
      await new Promise(requestAnimationFrame)
      expect(row).toHaveFocus()
      expect(mocks.openThread).not.toHaveBeenCalled()
      expect(mocks.openMainAgent).not.toHaveBeenCalled()
    }
  )

  it.each(
    [
      { id: "coach", student: true, enabled: false },
      { id: "optimistic-agent:coach", student: false, enabled: false },
      { id: "coach", student: false, enabled: true },
    ].flatMap((item) => [true, false].map((mobile) => ({ ...item, mobile })))
  )(
    "advertises the agent shortcut only when handled ($id, student=$student, mobile=$mobile)",
    ({ id, student, enabled, mobile }) => {
      if (student) {
        mocks.graphState = {
          alias: "test-org/test-course",
          kgID: "app_test-course_owner",
          status: "resolved",
          label: "Test Course",
          canWrite: false,
          role: "student",
          ready: true,
        }
      }
      mocks.agents = () => [agent(id, { name: "Coach" })]
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar mobile={mobile} />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      const row = screen.getByRole("button", { name: /^Coach$/ })
      const key = new KeyboardEvent("keydown", {
        key: "F10",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      fireEvent(row, key)
      expect(key.defaultPrevented).toBe(enabled)
      expect(row.getAttribute("aria-keyshortcuts")).toBe(
        enabled ? "Shift+F10" : null
      )
    }
  )

  it.each([
    ["main:A", true],
    ["main", true],
    ["side", false],
  ] as const)(
    "classifies fallback Space history row %s for title and menu",
    (id, isMain) => {
      const original = sidebarMenus.useSidebarContextMenus
      const openThreadContextMenu = vi.fn()
      const spy = vi
        .spyOn(sidebarMenus, "useSidebarContextMenus")
        .mockImplementation(() => ({
          ...original(),
          openThreadContextMenu,
        }))
      try {
        mocks.laneRows = [thread(id, { title: "Original" })]
        render(() => <BotSidebar mobile />)
        setSidebarDrill({
          kind: "agent",
          agent: agent("main", { kind: "main", mainThreadId: "", kgId: "A" }),
        })
        flush()
        const row = document.querySelector<HTMLButtonElement>(
          `[data-chat-thread-id="${id}"]`
        )!
        expect.soft(row).toHaveTextContent(isMain ? "Main chat" : "Original")
        fireEvent.keyDown(row, { key: "F10", shiftKey: true })
        expect.soft(openThreadContextMenu).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ id }),
          expect.objectContaining({
            isMain,
            displayTitle: isMain ? "Main chat" : undefined,
          })
        )
      } finally {
        spy.mockRestore()
      }
    }
  )

  it.each([
    ["main:A", true],
    ["side", false],
  ] as const)(
    "offers desktop history actions for %s consistent with the mobile menu",
    async (id, isMain) => {
      mocks.realThreadMenu = true
      mocks.laneRows = [thread(id, { title: "Original" })]
      render(() => <BotSidebar />)
      setSidebarDrill({
        kind: "agent",
        agent: agent("main", { kind: "main", mainThreadId: "", kgId: "A" }),
      })
      flush()
      const trigger = screen.getByRole("button", { name: /^Chat actions for / })
      expect
        .soft(trigger)
        .toHaveAccessibleName(
          isMain ? "Chat actions for Main chat" : "Chat actions for Original"
        )
      trigger.focus()
      fireEvent.keyDown(trigger, { key: "Enter" })
      flush()
      expect(await screen.findByRole("menuitem", { name: "Pin" })).toBeVisible()
      for (const name of ["Rename", "Archive"]) {
        const item = screen.queryByRole("menuitem", { name })
        if (isMain) expect.soft(item).toBeNull()
        else expect(item).toBeVisible()
      }
    }
  )

  it.each([
    [false, "next", false],
    [true, "next", false],
    [false, "previous", false],
    [true, "last", false],
    [true, "moved", false],
    [false, "press", false],
    [true, "changed", false],
    [false, "next", true],
    [true, "next", true],
    [false, "previous", true],
    [true, "last", true],
    [false, "last", true],
    [true, "moved", true],
    [false, "unpin", true],
    [true, "unpin", true],
    [false, "retained", true],
    [true, "retained", true],
  ] as const)(
    "keeps chat history focus after Archive, Undo and Unpin (mobile %s, %s, recent %s)",
    async (mobile, scenario, recent) => {
      mocks.realThreadMenu = true
      const original = ["first", "second", "third"].map((id) =>
        thread(id, recent ? { agentId: "ops", pinned: true } : {})
      )
      if (scenario === "unpin")
        original.push(thread("z", { agentId: "ops", pinned: true }))
      if (scenario === "last") original.splice(0, 1)
      if (scenario === "last" || scenario === "previous") original.pop()
      const [rows, setRows] = createSignal(original)
      if (recent) mocks.recentSessions = rows
      else mocks.laneSessions = rows
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <BotSidebar mobile={mobile} />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      if (!recent) setSidebarDrill({ kind: "agent", agent: agent("ops") })
      flush()
      const control = (id: string) => {
        const open = document.querySelector<HTMLButtonElement>(
          `[data-chat-thread-id="${id}"]`
        )!
        return mobile
          ? open
          : open.parentElement!.querySelector<HTMLButtonElement>(
              ".thread-row-menu"
            )!
      }
      const trigger = control("second")
      trigger.focus()
      fireEvent.keyDown(
        trigger,
        mobile ? { key: "F10", shiftKey: true } : { key: "Enter" }
      )
      flush()
      const unpin = scenario === "unpin" || scenario === "retained"
      const item = await screen.findByRole("menuitem", {
        name: unpin ? "Unpin" : "Archive",
      })
      if (mobile) {
        const menu = screen.getByRole("menu")
        if (unpin) {
          // Open chat, then Unpin.
          fireEvent.keyDown(menu, { key: "ArrowDown" })
          flush()
          fireEvent.keyDown(menu, { key: "ArrowDown" })
        } else fireEvent.keyDown(menu, { key: "End" })
        flush()
        fireEvent.keyDown(menu, { key: "Enter" })
      } else {
        item.focus()
        fireEvent.keyDown(item, { key: "Enter" })
        fireEvent.keyUp(item, { key: "Enter" })
      }
      flush()
      if (unpin)
        await waitFor(() =>
          expect(mocks.toastSuccess).toHaveBeenCalledWith("Chat unpinned")
        )
      else
        await waitFor(() =>
          expect(mocks.toastSuccess).toHaveBeenCalledWith(
            "Chat archived",
            expect.anything()
          )
        )
      await waitFor(() => expect(trigger).toHaveFocus())
      const fallback = document.querySelector<HTMLElement>(
        recent ? '[data-agent-thread="ops-main"]' : ".bot-threads__search"
      )!
      if (scenario === "moved") fallback.focus()
      if (scenario === "press") fireEvent.pointerDown(document.body)
      if (scenario === "changed")
        setSidebarDrill({ kind: "agent", agent: agent("billing") })
      if (unpin) {
        setRows(
          original.map((row) =>
            row.id === "second"
              ? {
                  ...row,
                  pinned: false,
                  updatedAt: new Date(
                    scenario === "retained" ? Date.now() : 0
                  ).toISOString(),
                }
              : row
          )
        )
      } else setRows(original.filter((row) => row.id !== "second"))
      flush()
      await new Promise(requestAnimationFrame)
      if (scenario === "retained") expect(trigger).toHaveFocus()
      else if (scenario === "moved" || scenario === "last")
        expect(fallback).toHaveFocus()
      else if (scenario === "press" || scenario === "changed")
        expect(document.body).toHaveFocus()
      else
        expect(
          control(scenario === "previous" ? "first" : "third")
        ).toHaveFocus()
      if (scenario !== "next") return
      if (mobile) {
        const neighbor = control("third")
        expect(
          fireEvent.keyDown(neighbor, { key: "Enter", repeat: true })
        ).toBe(false)
        expect(fireEvent.keyDown(neighbor, { key: "Enter" })).toBe(true)
      }
      const undo = mocks.toastSuccess.mock.calls[0]![1] as {
        action: { onClick: () => void }
      }
      const button = document.createElement("button")
      document.body.append(button)
      button.focus()
      undo.action.onClick()
      button.remove()
      setRows(original)
      flush()
      await new Promise(requestAnimationFrame)
      expect(control("second")).toHaveFocus()
    }
  )
  it("replaces per-row three-dots menus with touch long-press menus on mobile", () => {
    vi.useFakeTimers()
    try {
      mocks.agentsAvailable = true
      mocks.sections = [
        { id: "s1", name: "Work", position: 0, agentIds: [], threadIds: [] },
      ]
      mocks.counts = {
        providers: [{ provider: "telegram", total: 3, unread: 2 }],
      }
      mocks.sessions = [
        thread("ops-today", {
          agentId: "ops",
          lastActivityAt: new Date(Date.now() - 3_600_000).toISOString(),
        }),
      ]
      const queryClient = new QueryClient()
      const home = render(() => (
        <QueryClientProvider client={queryClient}>
          <ContextMenuProvider>
            <BotSidebar mobile />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))

      // Per-row three-dots triggers are absent on mobile home.
      expect(
        screen.queryByRole("button", { name: "Actions for Ditto" })
      ).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Agent actions for Ops agent" })
      ).toBeNull()

      // Long-pressing an agent row opens its consolidated context menu
      // (with Move to… submenu and Archive agent) and suppresses the trailing click.
      const ops = screen.getByRole("button", { name: /^Ops agent Keeps/ })
      ops.dispatchEvent(makeTouchPointer("pointerdown", { pointerId: 1 }))
      vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
      flush()
      expect(screen.getByTestId("ditto-context-menu")).toBeVisible()
      expect(
        screen.getByRole("menuitem", { name: "Customize" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("menuitem", { name: "Edit agent" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("menuitem", { name: "Move to…" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("menuitem", { name: "Archive agent" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("menuitem", { name: "Projects…" })).toBeNull()
      expect(screen.queryByRole("menuitem", { name: "Skills…" })).toBeNull()
      fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }))
      flush()
      expect(screen.getByRole("menuitem", { name: "Work" })).toBeInTheDocument()

      window.dispatchEvent(makeTouchPointer("pointerup", { pointerId: 1 }))
      fireEvent.click(ops)
      vi.advanceTimersByTime(20)
      expect(mocks.openThread).not.toHaveBeenCalled()

      // Long-pressing Main Ditto opens its consolidated menu without dead/redundant entries.
      const ditto = screen.getByRole("button", { name: "Ditto" })
      ditto.dispatchEvent(makeTouchPointer("pointerdown", { pointerId: 2 }))
      vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
      flush()
      expect(
        screen.getByRole("menu", { name: "Actions for Ditto" })
      ).toBeVisible()
      expect(
        screen.getByRole("menuitem", { name: "Customize" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("menuitem", { name: "Edit Ditto" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("menuitem", { name: "Copy link" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("menuitem", { name: "Mark all read" })
      ).toBeNull()
      expect(screen.queryByRole("menuitem", { name: "Open chat" })).toBeNull()
      expect(screen.queryByRole("menuitem", { name: "Memories" })).toBeNull()
      window.dispatchEvent(makeTouchPointer("pointerup", { pointerId: 2 }))
      fireEvent.click(ditto)
      expect(mocks.openMainAgent).not.toHaveBeenCalled()

      home.unmount()
      render(() => (
        <QueryClientProvider client={queryClient}>
          <ContextMenuProvider>
            <MobileAppsSheet
              pane={useAgentPaneDirectory()}
              close={() => {}}
              onNavigate={() => {}}
            >
              {null}
            </MobileAppsSheet>
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      // Long-pressing a Chat app tile on mobile enters iOS-style edit mode without drilling in.
      const telegram = screen.getByRole("button", { name: /^Telegram/ })
      telegram.dispatchEvent(makeTouchPointer("pointerdown", { pointerId: 3 }))
      vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
      flush()
      expect(screen.getByTestId("apps-edit-toggle")).toHaveTextContent("Done")
      expect(
        screen.getByRole("button", { name: "Hide Telegram" })
      ).toBeVisible()
      window.dispatchEvent(makeTouchPointer("pointerup", { pointerId: 3 }))
      fireEvent.click(telegram)
      expect(
        screen.queryByRole("button", { name: "Back to agents" })
      ).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("lists a single unified Discord entry in Chat apps on Ditto Desktop and opens the unified Discord pane", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelStatus: vi.fn().mockResolvedValue({ connected: false }),
        channelConversations: vi.fn().mockResolvedValue([]),
        onChannelEvent: () => () => {},
      },
    }
    mocks.counts = { providers: [] }
    mocks.laneRows = [
      thread("bot-discord-1", {
        type: "external",
        title: "#general",
        metadata: { provider: "discord" },
      }),
    ]
    try {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={client}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      const discordBtn = screen.getByRole("button", { name: "Discord" })
      expect(discordBtn).toBeVisible()
      fireEvent.click(discordBtn)
      flush()
      expect(
        screen.getByRole("heading", { level: 3, name: "Discord" })
      ).toBeVisible()
      expect(screen.queryByText("Discord on this Mac")).toBeNull()

      // Legacy local discord drill also resolves to the unified Discord pane.
      setSidebarDrill({ kind: "local", service: "discord" })
      flush()
      expect(
        screen.getByRole("heading", { level: 3, name: "Discord" })
      ).toBeVisible()
      expect(screen.queryByText("Discord on this Mac")).toBeNull()
    } finally {
      setSidebarDrill(null)
      setChannels({})
      mocks.connectorConnections = []
      mocks.connectorConnectionsSuccess = false
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
    }
  })

  it("pre-hydrates connected local Google Messages on Ditto Desktop mount so first open reuses synced chats immediately", async () => {
    setChannels({})
    const channelStatus = vi.fn().mockImplementation(async (service: string) =>
      service === "googlemessages"
        ? {
            connected: true,
            configured: true,
            user: { id: "gm-acct-1", displayName: "user@example.com" },
          }
        : { connected: false }
    )
    const channelConversations = vi
      .fn()
      .mockImplementation(async (service: string) =>
        service === "googlemessages"
          ? [
              {
                id: "conv-omar",
                accountId: "gm-acct-1",
                title: "Omar",
                kind: "direct",
                latestMessageAt: "2026-12-05T01:30:00.000Z",
              },
            ]
          : []
      )
    const onChannelEvent = vi.fn(() => () => {})
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelStatus,
        channelConversations,
        onChannelEvent,
      },
    }
    mocks.counts = { providers: [] }
    mocks.laneRows = []
    try {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={client}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      await waitFor(() => {
        expect(channelStatus).toHaveBeenCalledWith("googlemessages")
        expect(channelConversations).toHaveBeenCalledWith("googlemessages")
        expect(channels().googlemessages?.status?.connected).toBe(true)
        expect(channels().googlemessages?.loading).toBe(false)
        expect(channels().googlemessages?.rows.map((r) => r.title)).toEqual([
          "Omar",
        ])
        expect(onChannelEvent).toHaveBeenCalledTimes(1)
      })

      const gmBtn = screen.getByRole("button", { name: "Google Messages" })
      fireEvent.click(gmBtn)
      flush()

      expect(
        screen.getByRole("heading", { level: 3, name: "Google Messages" })
      ).toBeVisible()
      // Opening the pane must reuse the pre-hydrated state without refiring status/conversations.
      expect(channelStatus).toHaveBeenCalledTimes(1)
      expect(channelConversations).toHaveBeenCalledTimes(1)
    } finally {
      setSidebarDrill(null)
      setChannels({})
      mocks.connectorConnections = []
      mocks.connectorConnectionsSuccess = false
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
    }
  })

  it("does not subscribe or preload local chat rows on mount when Google Messages is disconnected", async () => {
    setChannels({})
    const channelStatus = vi.fn().mockResolvedValue({ connected: false })
    const channelConversations = vi.fn().mockResolvedValue([])
    const onChannelEvent = vi.fn(() => () => {})
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelStatus,
        channelConversations,
        onChannelEvent,
      },
    }
    mocks.counts = { providers: [] }
    mocks.laneRows = []
    try {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={client}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      await waitFor(() => {
        expect(channelStatus).toHaveBeenCalledWith("googlemessages")
        expect(channels().googlemessages?.loading).toBe(false)
      })
      expect(channelConversations).not.toHaveBeenCalled()
      expect(onChannelEvent).not.toHaveBeenCalled()
    } finally {
      setSidebarDrill(null)
      setChannels({})
      mocks.connectorConnections = []
      mocks.connectorConnectionsSuccess = false
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
    }
  })

  it("attaches Google Messages warm-up to an already-in-flight refresh without queuing a duplicate fetch", async () => {
    setChannels({})
    let resolveStatus!: (value: {
      connected: boolean
      configured: boolean
      user: { id: string; displayName: string }
    }) => void
    const channelStatus = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve
        })
    )
    const channelConversations = vi.fn().mockResolvedValue([
      {
        id: "conv-omar",
        accountId: "gm-acct-1",
        title: "Omar",
        kind: "direct",
        latestMessageAt: "2026-12-05T01:30:00.000Z",
      },
    ])
    const onChannelEvent = vi.fn(() => () => {})
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      channels: {
        channelStatus,
        channelConversations,
        onChannelEvent,
      },
    }
    mocks.counts = { providers: [] }
    mocks.laneRows = []
    try {
      const preflight = refreshChannel("googlemessages")
      flush()
      expect(channels().googlemessages?.loading).toBe(true)
      expect(channels().googlemessages?.status).toBeUndefined()

      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={client}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()
      expect(onChannelEvent).not.toHaveBeenCalled()

      resolveStatus({
        connected: true,
        configured: true,
        user: { id: "gm-acct-1", displayName: "user@example.com" },
      })
      await preflight

      await waitFor(() => {
        expect(channels().googlemessages?.status?.connected).toBe(true)
        expect(channels().googlemessages?.loading).toBe(false)
        expect(onChannelEvent).toHaveBeenCalledTimes(1)
      })
      expect(channelStatus).toHaveBeenCalledTimes(1)
      expect(channelConversations).toHaveBeenCalledTimes(1)
    } finally {
      setSidebarDrill(null)
      setChannels({})
      mocks.connectorConnections = []
      mocks.connectorConnectionsSuccess = false
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
    }
  })

  it("re-verifies Google Messages status instead of warming from a previous bridge's stale connected status", async () => {
    setChannels({})
    const oldBridge = {
      channelStatus: vi.fn().mockResolvedValue({
        connected: true,
        configured: true,
        user: { id: "gm-old", displayName: "old@example.com" },
      }),
      channelConversations: vi.fn().mockResolvedValue([
        {
          id: "conv-old",
          accountId: "gm-old",
          title: "Old Chat",
          kind: "direct",
        },
      ]),
      onChannelEvent: vi.fn(() => () => {}),
    }
    const newBridge = {
      channelStatus: vi.fn().mockResolvedValue({ connected: false }),
      channelConversations: vi.fn().mockResolvedValue([]),
      onChannelEvent: vi.fn(() => () => {}),
    }
    mocks.counts = { providers: [] }
    mocks.laneRows = []
    try {
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
        channels: oldBridge,
      }
      await refreshChannel("googlemessages")
      flush()
      expect(channels().googlemessages?.status?.connected).toBe(true)

      // Replace the bridge with a disconnected one before BotSidebar mounts.
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
        channels: newBridge,
      }
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={client}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()

      await waitFor(() => {
        expect(newBridge.channelStatus).toHaveBeenCalledWith("googlemessages")
        expect(channels().googlemessages?.status?.connected).toBe(false)
        expect(channels().googlemessages?.loading).toBe(false)
      })
      expect(newBridge.channelConversations).not.toHaveBeenCalled()
      expect(newBridge.onChannelEvent).not.toHaveBeenCalled()
    } finally {
      setSidebarDrill(null)
      setChannels({})
      mocks.connectorConnections = []
      mocks.connectorConnectionsSuccess = false
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
    }
  })

  it("does not register or open a shared agent with an empty mainThreadId", () => {
    mocks.sharedAgents = () => [
      {
        id: "shared-empty",
        name: "Broken Shared Agent",
        status: "active",
        mainThreadId: "",
        shareId: "share-empty",
        ownerUid: "owner-1",
        ownerName: "Owner One",
        ownerHandle: "ownerone",
        role: "editor",
        ownerAccountAnswers: false,
        lastActivityAt: null,
        sharedAt: "2026-10-01T00:00:00Z",
        createdAt: "2026-10-01T00:00:00Z",
        updatedAt: "2026-10-01T00:00:00Z",
        metadata: {},
      },
    ]
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <ContextMenuProvider>
          <BotSidebar />
        </ContextMenuProvider>
      </QueryClientProvider>
    ))
    flush()
    const rowButton = screen.getByRole("button", {
      name: /Broken Shared Agent/i,
    })
    fireEvent.click(rowButton, { detail: 1 })
    flush()
    expect(mocks.focusMainInput).not.toHaveBeenCalled()
    expect(mocks.register).not.toHaveBeenCalled()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  function renderSharedOps() {
    const [sharedList, setSharedList] = createSignal<SharedAgentSummary[]>([
      {
        id: "shared-agent-1",
        name: "Shared Ops",
        status: "active",
        mainThreadId: "shared-thread-1",
        shareId: "share-1",
        ownerUid: "owner-1",
        ownerName: "Owner One",
        ownerHandle: "ownerone",
        role: "editor",
        ownerAccountAnswers: false,
        lastActivityAt: null,
        sharedAt: "2026-10-01T00:00:00Z",
        createdAt: "2026-10-01T00:00:00Z",
        updatedAt: "2026-10-01T00:00:00Z",
        metadata: {},
      },
    ])
    mocks.sharedAgents = sharedList
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <ContextMenuProvider>
          <BotSidebar />
        </ContextMenuProvider>
      </QueryClientProvider>
    ))
    flush()
    return {
      button: screen.getByRole("button", { name: /Shared Ops/i }),
      setSharedList,
    }
  }

  it.each([
    ["mouse", 1, true],
    ["touch", 1, false],
    ["keyboard", 0, false],
  ] as const)(
    "opens a shared agent with %s and respects composer focus",
    (input, detail, focus) => {
      const { button } = renderSharedOps()
      const click = new MouseEvent("click", { bubbles: true, detail })
      if (input !== "keyboard")
        Object.defineProperty(click, "pointerType", { value: input })
      fireEvent(button, click)
      flush()
      expect(mocks.openThread).toHaveBeenCalledWith("shared-thread-1")
      expect(mocks.focusMainInput).toHaveBeenCalledTimes(focus ? 1 : 0)
    }
  )

  it("opens a shared agent only once per Enter press", () => {
    const { button } = renderSharedOps()
    const enter = (repeat: boolean) => {
      if (fireEvent.keyDown(button, { key: "Enter", repeat }))
        fireEvent.click(button, { detail: 0 })
      flush()
    }
    enter(false)
    enter(true)
    enter(true)
    expect(mocks.register).toHaveBeenCalledTimes(1)
    expect(mocks.openThread).toHaveBeenCalledTimes(1)
    fireEvent.keyUp(button, { key: "Enter" })
    enter(false)
    expect(mocks.openThread).toHaveBeenCalledTimes(2)
  })

  it("unregisters locally registered shared thread metadata when a share is revoked", () => {
    const { button, setSharedList } = renderSharedOps()
    fireEvent.click(button)
    flush()
    expect(mocks.register).toHaveBeenCalledTimes(1)
    expect(mocks.openThread).toHaveBeenCalledWith("shared-thread-1")
    expect(mocks.unregister).not.toHaveBeenCalled()

    setSharedList([])
    flush()
    expect(mocks.unregister).toHaveBeenCalledWith(
      "shared-thread-1",
      "shared-agent-1"
    )
  })

  it.each([
    { input: "mouse", target: "Agent B", detail: 1, touch: false, focus: true },
    { input: "mouse", target: "Agent A", detail: 1, touch: false, focus: true },
    { input: "keys", target: "Agent B", detail: 0, touch: false, focus: false },
    { input: "touch", target: "Agent B", detail: 1, touch: true, focus: false },
    {
      input: "mouse on touch-primary",
      target: "Agent B",
      detail: 1,
      touch: true,
      pointerType: "mouse",
      focus: true,
    },
    {
      input: "touch on mouse-primary",
      target: "Agent B",
      detail: 1,
      touch: false,
      pointerType: "touch",
      focus: false,
    },
    {
      input: "pen on mouse-primary",
      target: "Agent B",
      detail: 1,
      touch: false,
      pointerType: "pen",
      focus: false,
    },
  ])(
    "opening $target with $input moves focus to the composer: $focus",
    async ({ target, detail, touch, focus, pointerType }) => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: touch && query === "(pointer: coarse)",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
      onTestFinished(() => void vi.unstubAllGlobals())
      mocks.activeThreadId = "agent-a-main"
      mocks.agents = () => [
        agent("agent-a", { name: "Agent A" }),
        agent("agent-b", { name: "Agent B" }),
      ]
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={client}>
          <ContextMenuProvider>
            <BotSidebar />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      flush()

      const click = new MouseEvent("click", { bubbles: true, detail })
      if (pointerType)
        Object.defineProperty(click, "pointerType", { value: pointerType })
      fireEvent(screen.getByRole("button", { name: target }), click)
      flush()

      await waitFor(() => expect(mocks.openThread).toHaveBeenCalledOnce())
      expect(mocks.focusMainInput).toHaveBeenCalledTimes(focus ? 1 : 0)
      expect(mocks.setMessage).not.toHaveBeenCalled()
    }
  )

  const makeTouchPointer = (
    type: string,
    init: { pointerId?: number; clientX?: number; clientY?: number } = {}
  ) => {
    const event = new Event(type, {
      bubbles: true,
      cancelable: true,
    }) as PointerEvent
    Object.defineProperties(event, {
      pointerId: { value: init.pointerId ?? 1 },
      pointerType: { value: "touch" },
      isPrimary: { value: true },
      clientX: { value: init.clientX ?? 120 },
      clientY: { value: init.clientY ?? 180 },
    })
    return event
  }

  it.each(["right click", "Shift+F10", "long press"])(
    "keeps student Main navigable without a menu on %s",
    async (gesture) => {
      vi.useFakeTimers()
      try {
        const kgID = "app_test-course_owner"
        mocks.graphState = {
          alias: "test-org/test-course",
          kgID,
          status: "resolved",
          label: "Test Course",
          canWrite: false,
          canChat: true,
          canAdminister: false,
          role: "student",
          isStudent: true,
          ready: true,
        }

        mocks.agents = () => [
          agent("main", {
            kind: "main",
            name: "",
            kgId: kgID,
          }),
        ]
        mocks.sessions = [
          thread("private-main", {
            agentId: "main",
            visibility: "private",
            kgID,
          }),
        ]
        render(() => (
          <QueryClientProvider client={new QueryClient()}>
            <ContextMenuProvider>
              <BotSidebar mobile={gesture !== "right click"} />
            </ContextMenuProvider>
          </QueryClientProvider>
        ))
        const main = screen.getByRole("button", { name: "Ditto" })
        if (gesture === "right click")
          fireEvent.contextMenu(main, { button: 2 })
        else if (gesture === "Shift+F10")
          fireEvent.keyDown(main, { key: "F10", shiftKey: true })
        else {
          main.dispatchEvent(makeTouchPointer("pointerdown"))
          vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
          window.dispatchEvent(makeTouchPointer("pointerup"))
        }
        flush()
        expect(screen.queryByTestId("ditto-context-menu")).toBeNull()
        expect(main).not.toHaveAttribute("aria-keyshortcuts")
        fireEvent.click(main)
        // Mobile opens after the next paint, desktop in a microtask.
        await vi.advanceTimersByTimeAsync(20)
        expect(mocks.openThread).toHaveBeenCalledWith("private-main")
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it("reports a failed private thread after navigating within the same Space", async () => {
    const first = Promise.withResolvers<{ err: Error }>()
    vi.mocked(ensureStudentPrivateThread).mockReturnValueOnce(first.promise)
    mocks.graphState = {
      alias: "test-org/test-course",
      kgID: "app_test-course_owner",
      status: "resolved",
      label: "Test Course",
      canWrite: false,
      canChat: true,
      canAdminister: false,
      role: "student",
      isStudent: true,
      ready: true,
    }
    mocks.agents = () => [agent("First"), agent("Second")]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "First" }))
    await Promise.resolve()
    mocks.activeThreadId = "recent"
    const err = new Error("Could not open private chat")
    first.resolve({ err })
    await first.promise
    expect(mocks.notifyError).toHaveBeenCalledWith(
      err,
      expect.anything(),
      expect.objectContaining({ where: "Sidebar" })
    )
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it.each(["pending", "existing", "repeated", "unmounted"] as const)(
    "keeps a newer rail selection ahead of an expanded sidebar request (%s)",
    async (scenario) => {
      const first = Promise.withResolvers<{ ok: Session }>()
      const second = Promise.withResolvers<{ ok: Session }>()
      vi.mocked(ensureStudentPrivateThread).mockReturnValueOnce(first.promise)
      if (scenario !== "existing")
        vi.mocked(ensureStudentPrivateThread).mockReturnValueOnce(
          scenario === "repeated" ? first.promise : second.promise
        )
      mocks.graphState = {
        alias: "test-org/test-course",
        kgID: "app_test-course_owner",
        status: "resolved",
        label: "Test Course",
        canWrite: false,
        canChat: true,
        canAdminister: false,
        role: "student",
        isStudent: true,
        ready: true,
      }
      mocks.agents = () => [agent("First"), agent("Second")]
      if (scenario === "existing") {
        mocks.sessions = [
          thread("private-b", {
            agentId: "Second",
            kgID: "app_test-course_owner",
            visibility: "private",
          }),
        ]
        mocks.activeThreadId = "private-b"
      }
      if (scenario !== "unmounted")
        mocks.openThread.mockImplementationOnce((id: string) => {
          mocks.activeThreadId = id
        })
      const expanded = render(() => <BotSidebar />)
      fireEvent.click(screen.getByRole("button", { name: "First" }))
      await Promise.resolve()
      // Collapsing keeps the expanded pane mounted behind the rail.
      expanded.container.hidden = true
      const rail = render(() => (
        <ShellNavigationContext
          value={{
            openSidebar: vi.fn(),
            sidebarOpen: () => false,
            openQuickSearch: vi.fn(),
          }}
        >
          <StudioRail
            student
            studentKgID="app_test-course_owner"
            account={<button type="button">Account</button>}
            settingsNav={() => <nav />}
          />
        </ShellNavigationContext>
      ))
      flush()
      fireEvent.click(
        screen.getByRole("button", {
          name: scenario === "repeated" ? "First" : "Second",
        })
      )
      expect(ensureStudentPrivateThread).toHaveBeenCalledTimes(
        scenario === "existing" ? 1 : 2
      )
      if (scenario === "unmounted") rail.unmount()
      first.resolve({ ok: { id: "private-a" } as Session })
      await first.promise
      await Promise.resolve()
      second.resolve({ ok: { id: "private-b" } as Session })
      await second.promise
      if (scenario === "unmounted")
        expect(mocks.openThread).not.toHaveBeenCalled()
      else
        expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith(
          scenario === "repeated" ? "private-a" : "private-b"
        )
    }
  )

  it("ignores a late private thread after a newer agent click", async () => {
    const first = Promise.withResolvers<{ ok: Session }>()
    vi.mocked(ensureStudentPrivateThread)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ok: { id: "private-b" } as Session })
    mocks.graphState = {
      alias: "test-org/test-course",
      kgID: "app_test-course_owner",
      status: "resolved",
      label: "Test Course",
      canWrite: false,
      canChat: true,
      canAdminister: false,
      role: "student",
      isStudent: true,
      ready: true,
    }
    mocks.agents = () => [agent("First"), agent("Second")]
    render(() => <BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "First" }))
    await Promise.resolve()
    fireEvent.click(screen.getByRole("button", { name: "Second" }))
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("private-b")
    first.resolve({ ok: { id: "private-a" } as Session })
    await first.promise
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("private-b")
  })

  it("hides New agent and routes student agent clicks to their private thread", async () => {
    mocks.graphState = {
      alias: "test-org/test-course",
      kgID: "app_test-course_owner",
      status: "resolved",
      label: "Test Course",
      canWrite: false,
      canChat: true,
      canAdminister: false,
      role: "student",
      isStudent: true,
      ready: true,
    }
    mocks.agents = () => [
      agent("course-coach", {
        name: "Course Coach",
        mainThreadId: "coach-shared-main",
        kgId: "app_test-course_owner",
      }),
    ]
    mocks.sessions = [
      {
        id: "student-private-thread-1",
        type: "chat",
        title: "Course Coach",
        status: "active",
        pinned: false,
        agentId: "course-coach",
        threadKind: "normal",
        visibility: "private",
        kgID: "app_test-course_owner",
        createdAt: "2026-12-15T10:00:00Z",
        updatedAt: "2026-12-15T10:00:00Z",
      },
    ]
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <ContextMenuProvider>
          <BotSidebar />
        </ContextMenuProvider>
      </QueryClientProvider>
    ))
    flush()

    expect(screen.queryByRole("button", { name: /New agent/i })).toBeNull()
    expect(screen.queryByText("Your agents")).toBeNull()
    expect(screen.getByText("Course")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^Course Coach$/i }))
    flush()

    await waitFor(() =>
      expect(mocks.openThread).toHaveBeenCalledWith("student-private-thread-1")
    )
    expect(mocks.openThread).not.toHaveBeenCalledWith("coach-shared-main")
  })
})

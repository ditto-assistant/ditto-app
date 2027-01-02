/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectedAppResult } from "@/lib/connectedAppSearch"
import type { Memory } from "@/types/memory"

const fileMocks = vi.hoisted(() => ({
  files: [] as Array<{
    id: string
    agentId: string
    title: string
    path: string
    fileType: string
  }>,
  pending: false,
  failed: (): boolean => false,
  refetch: vi.fn(),
  reads: 0,
  enabled: undefined as (() => boolean) | undefined,
  viewArtifact: vi.fn(),
}))
// Without a provider, Plural leaves "{n}" in the text; fill it in so tests can
// read the announced count.
vi.mock("@/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n")>()),
  Plural: (props: { n: number; one: string; other: string }) => (
    <>
      {(props.n === 1 ? props.one : props.other).replace(
        "{n}",
        String(props.n)
      )}
    </>
  ),
}))
const workflowMocks = await vi.hoisted(async () => {
  const { createSignal } = await import("solid-js")
  type ListStatus = "pending" | "error" | "success"
  // Status is a signal so a test can move a list from pending to loaded
  // under the open search (DITTO-2199).
  const [automationsStatus, setAutomationsStatus] =
    createSignal<ListStatus>("success")
  const [recipesStatus, setRecipesStatus] = createSignal<ListStatus>("success")
  // Getters, not a spread: the component must read status reactively.
  const list = <T,>(
    status: () => ListStatus,
    data: () => T,
    refetch: () => unknown
  ) => ({
    get isPending() {
      return status() === "pending"
    },
    get isSuccess() {
      return status() === "success"
    },
    get isError() {
      return status() === "error"
    },
    isRefetchError: false,
    get data() {
      if (status() !== "success") throw new Error("Unloaded workflow list read")
      return data()
    },
    refetch,
  })
  return {
    automations: [] as Array<Record<string, unknown>>,
    recipes: [] as Array<Record<string, unknown>>,
    automationsEnabled: undefined as (() => boolean) | undefined,
    recipesEnabled: undefined as (() => boolean) | undefined,
    openWorkflowTarget: vi.fn(),
    automationsStatus,
    setAutomationsStatus,
    recipesStatus,
    setRecipesStatus,
    refetchAutomations: vi.fn(),
    refetchRecipes: vi.fn(),
    list,
  }
})
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: (opts: { enabled?: () => boolean } = {}) => {
    workflowMocks.automationsEnabled = opts.enabled
    return workflowMocks.list(
      workflowMocks.automationsStatus,
      () => ({ automations: workflowMocks.automations }),
      workflowMocks.refetchAutomations
    )
  },
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipesList: (opts: { enabled?: () => boolean } = {}) => {
    workflowMocks.recipesEnabled = opts.enabled
    return workflowMocks.list(
      workflowMocks.recipesStatus,
      () => ({ recipes: workflowMocks.recipes }),
      workflowMocks.refetchRecipes
    )
  },
}))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: (...args: unknown[]) =>
    workflowMocks.openWorkflowTarget(...args),
}))
const appMocks = vi.hoisted(() => ({
  apps: [] as ConnectedAppResult[],
  failed: false,
  enabled: undefined as (() => boolean) | undefined,
  retry: vi.fn(),
  navigate: vi.fn(),
  requestManager: vi.fn(),
}))
vi.mock("@/hooks/useConnectedAppSearch", () => ({
  useConnectedAppSearch: (enabled: () => boolean) => {
    appMocks.enabled = enabled
    return {
      apps: () => appMocks.apps,
      isLoading: () => false,
      isError: () => enabled() && appMocks.failed,
      retry: appMocks.retry,
    }
  },
}))
vi.mock("@solidjs/router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@solidjs/router")>()),
  useNavigate: () => appMocks.navigate,
}))
vi.mock("@/components/apps/connectorManagerRequest", () => ({
  requestConnectorManager: appMocks.requestManager,
}))
const motionPolicy = vi.hoisted(() => ({ spatial: true }))
vi.mock("@/lib/interfaceMotion", () => ({
  interfaceSpatialMotionAllowed: () => motionPolicy.spatial,
}))
const mockOnClose = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockRegisterThreadMetadata = vi.fn()
const mockFocusMainInput = vi.fn()
const mockSetMessage = vi.fn()
const mockTrack = vi.fn()
const mockSetPendingMemory = vi.fn()
const mockRequestThreadView = vi.hoisted(() => vi.fn())
const mockRequestSettings = vi.hoisted(() => vi.fn())
const mockSetSettingsSurfaceTab = vi.hoisted(() => vi.fn())

const mockUnifiedSearchState = {
  subjects: [],
  memories: [] as Memory[],
  externalMemories: [],
  pairDetails: {},
  isSearching: false,
  searchTerm: null as string | null,
  error: null as string | null,
  search: vi.fn(async () => {}),
  clear: vi.fn(),
}

const mockSessions = [
  {
    id: "thread-1",
    title: "Ditto Features",
    type: "chat",
    updatedAt: "2026-05-01T12:00:00.000Z",
  },
  {
    id: "thread-2",
    title: "Ditto Debug",
    type: "chat",
    updatedAt: "2026-04-30T12:00:00.000Z",
  },
]

// Extra loaded sidebar rows and their agents (the picker's empty-query source).
const mockLoadedThreads = {
  sessions: [] as Array<Record<string, unknown>>,
  agents: [] as Array<Record<string, unknown>>,
}

const threadSearchSignals = await vi.hoisted(async () => {
  const { createSignal } = await import("solid-js")
  const [version, setVersion] = createSignal(0)
  const [activeThreadId, setActiveThreadId] = createSignal<string | null>(null)
  return {
    version,
    bump: () => setVersion((v) => v + 1),
    activeThreadId,
    setActiveThreadId,
  }
})

const mockExtraSettingsItems: Array<{
  id: string
  label: string
  pageTitle?: string
  icon: null
  aliases?: string[]
}> = []

const mockThreadSearchState = {
  queryAccessor: undefined as undefined | (() => string),
  sessions: [] as typeof mockSessions,
  agents: [] as Array<{
    id: string
    kind: string
    name: string
    mainThreadId: string
    kgId: string
    status: string
    pinned?: boolean
    threadCount?: number
    lastActivityAt?: Date | string | null
    createdAt?: Date | string
    updatedAt?: Date | string
    metadata?: Record<string, unknown>
    connections?: unknown[]
  }>,
  settledQuery: undefined as undefined | string,
  isEnabled: true,
  isPending: false,
  hasNextPage: false,
  isFetching: false,
  isError: false,
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
}

type TestHotkeyDefinition = {
  hotkey: string
  callback: (event: KeyboardEvent, context: { hotkey: string }) => void
}

type TestHotkeyOptions = {
  enabled?: boolean
  target?: HTMLElement | Document | Window | null
}

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )

  return {
    FileText: Icon,
    Bot: Icon,
    Hash: Icon,
    Loader2: Icon,
    MessageCircle: Icon,
    MessageSquare: Icon,
    Network: Icon,
    Pin: Icon,
    Search: Icon,
    Sparkles: Icon,
    Workflow: Icon,
    X: Icon,
    XIcon: Icon,
  }
})

vi.mock("@/lib/hotkeys", () => ({
  createHotkeys: (
    hotkeys: TestHotkeyDefinition[] | (() => TestHotkeyDefinition[]),
    options: TestHotkeyOptions | (() => TestHotkeyOptions)
  ) => {
    queueMicrotask(() => {
      const getOptions = () =>
        typeof options === "function" ? options() : options
      const target = getOptions().target

      if (!target) return

      target.addEventListener("keydown", (event: Event) => {
        if (!(event instanceof KeyboardEvent)) return
        if (getOptions().enabled === false) return

        const definitions = typeof hotkeys === "function" ? hotkeys() : hotkeys
        const definition = definitions.find((item) => item.hotkey === event.key)
        definition?.callback(event, { hotkey: event.key })
      })
    })
  },
}))

vi.mock("@/components/ui/badge", () => ({
  Badge: (props: { children: JSX.Element }) => <span>{props.children}</span>,
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    onClick?: () => void
    "aria-label"?: string
    title?: string
  }) => (
    <button
      type="button"
      onClick={props.onClick}
      aria-label={props["aria-label"]}
      title={props.title}
    >
      {props.children}
    </button>
  ),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput: mockFocusMainInput,
    message: () => "",
    setMessage: mockSetMessage,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useRecentArtifactsInfinite: (options: { enabled: () => boolean }) => {
    fileMocks.enabled = options.enabled
    return {
      get isPending() {
        return fileMocks.pending
      },
      get isSuccess() {
        return !fileMocks.pending && !fileMocks.failed()
      },
      isRefetchError: false,
      get isError() {
        return fileMocks.failed()
      },
      get data() {
        fileMocks.reads++
        if (fileMocks.pending) throw new Error("Pending files read")
        return { pages: [{ items: fileMocks.files }] }
      },
      refetch: fileMocks.refetch,
    }
  },
}))
const surfaceMocks = vi.hoisted(() => ({
  surface: "chat",
  applyView: vi.fn(),
  openModal: vi.fn(),
  requestArtifactWorkspaceMode: vi.fn(),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    surface: () => surfaceMocks.surface,
    applyView: surfaceMocks.applyView,
  }),
}))
vi.mock("@/hooks/useModal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useModal")>()),
  useModal: () => ({
    createOpenHandler:
      (...args: unknown[]) =>
      () =>
        surfaceMocks.openModal(...args),
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  requestArtifactWorkspaceMode: surfaceMocks.requestArtifactWorkspaceMode,
  useArtifactViewer: () => ({ viewArtifact: fileMocks.viewArtifact }),
}))
vi.mock("@/hooks/useUnifiedMemorySearch", () => ({
  useUnifiedMemorySearch: () => mockUnifiedSearchState,
}))

vi.mock("@/hooks/useMemoryNodeViewer", () => ({
  setPendingMemory: (...args: Parameters<typeof mockSetPendingMemory>) =>
    mockSetPendingMemory(...args),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSubjectView: vi.fn(),
  requestThreadView: mockRequestThreadView,
  requestSettings: mockRequestSettings,
  setSettingsSurfaceTab: mockSetSettingsSurfaceTab,
}))

vi.mock("@/components/modals/Settings/settingsNav", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/components/modals/Settings/settingsNav")
  >()),
  settingsNavItems: () => [
    { id: "preferences", label: "Preferences", icon: null },
    { id: "models", label: "Models", icon: null },
    { id: "friends", label: "Friends", icon: null, aliases: ["contacts"] },
    ...mockExtraSettingsItems,
  ],
}))

const activeGraph = vi.hoisted(() => ({ kgID: "" }))
const directoryMocks = await vi.hoisted(async () => {
  const { createSignal } = await import("solid-js")
  const [version, setVersion] = createSignal(0)
  return {
    version,
    bump: () => setVersion((value) => value + 1),
    agents: [] as unknown[],
    hasNextPage: false,
    isError: false,
    fetchNextPage: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
    hasMoreSessions: false,
    fetchMoreSessions: vi.fn(async () => {}),
  }
})
vi.mock("@/hooks/useChatAgentDirectory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useChatAgentDirectory")>()),
  useChatAgentDirectory: () => ({
    agents: () => {
      directoryMocks.version()
      return directoryMocks.agents
    },
    firstPartyApps: () => [],
    isError: () => {
      directoryMocks.version()
      return directoryMocks.isError
    },
    hasNextPage: () => {
      directoryMocks.version()
      return directoryMocks.hasNextPage
    },
    fetchNextPage: directoryMocks.fetchNextPage,
    retry: directoryMocks.retry,
  }),
}))
vi.mock("@/hooks/useActiveGraph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphKgID: () => () => activeGraph.kgID,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: threadSearchSignals.activeThreadId,
    setActiveThreadId: mockSetActiveThreadId,
    sessions: () => {
      directoryMocks.version()
      return [...mockSessions, ...mockLoadedThreads.sessions]
    },
    hasNextPage: () => {
      directoryMocks.version()
      return directoryMocks.hasMoreSessions
    },
    fetchNextPage: directoryMocks.fetchMoreSessions,
    isError: () => false,
    refetchThreads: vi.fn(async () => {}),
    sidebarAgents: () => mockLoadedThreads.agents,
    registerThreadMetadata: mockRegisterThreadMetadata,
  }),
  useThreadSearch: (query: () => string) => {
    mockThreadSearchState.queryAccessor = query
    return {
      sessions: () => {
        threadSearchSignals.version()
        const term = query().trim().toLowerCase()
        // "chats" finds the two chats without the main agent, also named Ditto.
        if (term === "ditto" || term === "chats") return mockSessions
        return mockThreadSearchState.sessions
      },
      agents: () => {
        threadSearchSignals.version()
        return mockThreadSearchState.agents
      },
      settledQuery: () => {
        threadSearchSignals.version()
        return mockThreadSearchState.settledQuery
      },
      isEnabled: () => {
        threadSearchSignals.version()
        return mockThreadSearchState.isEnabled
      },
      isPending: () => {
        threadSearchSignals.version()
        return mockThreadSearchState.isPending
      },
      isFetching: () => {
        threadSearchSignals.version()
        return mockThreadSearchState.isFetching
      },
      hasNextPage: () => {
        threadSearchSignals.version()
        return mockThreadSearchState.hasNextPage
      },
      isError: () => {
        threadSearchSignals.version()
        return mockThreadSearchState.isError
      },
      refetch: mockThreadSearchState.refetch,
      fetchNextPage: mockThreadSearchState.fetchNextPage,
    }
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "quick-search-user" }) }),
}))

const enabledFlags = vi.hoisted(() => new Set<string>())
vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeatureLookup: () => (key: string) => enabledFlags.has(key),
}))

const avatarMocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  missing: new Error("No avatar"),
}))
vi.mock("@/api/connectors", () => ({
  fetchConnectorAvatar: avatarMocks.fetch,
  ErrorConnectorAvatarMissing: avatarMocks.missing,
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ data: undefined, isLoading: false }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mockTrack>) => mockTrack(...args),
}))

import QuickSearch from "@/components/QuickSearch"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { JSX } from "@solidjs/web"

const searchInput = () => screen.getByRole("combobox", { name: "Search Ditto" })

describe("QuickSearch keyboard navigation", () => {
  it("queues the dialog picker in the shared drawer and focuses it only when active", async () => {
    const [prompt, setPrompt] = createSignal(true)
    render(() => (
      <>
        <Dialog open={prompt()} onOpenChange={setPrompt}>
          <DialogContent>
            <DialogTitle>Earlier prompt</DialogTitle>
            <button onClick={() => setPrompt(false)}>Finish earlier</button>
          </DialogContent>
        </Dialog>
        <QuickSearch isOpen onClose={mockOnClose} showAgentsWhenEmpty />
      </>
    ))
    expect(screen.queryByRole("dialog", { name: "Quick search" })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Search Ditto" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Finish earlier" }))
    flush()
    const picker = await screen.findByRole("dialog", { name: "Quick search" })
    expect(picker.closest("#v2-top-drawer-root")).not.toBeNull()
    expect(picker).toHaveClass("top-drawer-dialog")
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    await waitFor(() => expect(searchInput()).toHaveFocus())
    fireEvent.click(screen.getByRole("option", { name: /Ditto Features/ }))
    flush()
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-1")
  })

  it("opens a real file result with its owning agent", async () => {
    fileMocks.files = [
      {
        id: "brief-7",
        agentId: "research",
        title: "Research brief",
        path: "research/brief.md",
        fileType: "markdown",
      },
    ]
    render(() => (
      <QuickSearch
        isOpen
        onClose={mockOnClose}
        sections={["files"]}
        initialQuery="research"
      />
    ))
    fireEvent.click(
      screen.getByRole("option", { name: "Research brief research/brief.md" })
    )
    flush()
    expect(fileMocks.viewArtifact).toHaveBeenCalledWith("brief-7", "research")
    expect(mockOnClose).toHaveBeenCalledOnce()
  })
  it.each(["keyboard", "pointer", "changed query"])(
    "handles a file search failure with %s",
    async (scenario) => {
      const [failed, setFailed] = createSignal(true)
      fileMocks.failed = failed
      fileMocks.refetch.mockImplementation(() => setFailed(false))
      render(() => (
        <QuickSearch
          isOpen
          onClose={mockOnClose}
          sections={["files"]}
          initialQuery="brief"
        />
      ))
      await new Promise(requestAnimationFrame)
      const input = searchInput()
      const retry = screen.getByRole("button", { name: "Retry files" })
      if (scenario === "changed query") {
        fireEvent.input(input, { target: { value: "new" } })
        flush()
        expect(screen.getByText("Searching files…")).toBeVisible()
        expect(retry.isConnected).toBe(false)
        expect(screen.queryByText("Files could not be searched.")).toBeNull()
        return
      }
      retry.focus()
      fireEvent.click(retry, { detail: scenario === "keyboard" ? 0 : 1 })
      flush()
      expect(fileMocks.refetch).toHaveBeenCalledOnce()
      expect(retry.isConnected).toBe(false)
      if (scenario === "keyboard") expect(input).toHaveFocus()
      else expect(input).not.toHaveFocus()
    }
  )
  it("keeps pending file queries inside the search surface", () => {
    fileMocks.pending = true
    render(() => (
      <QuickSearch
        isOpen
        onClose={mockOnClose}
        sections={["files"]}
        initialQuery="research"
      />
    ))
    expect(screen.getByText("Searching files…")).toBeVisible()
    expect(fileMocks.reads).toBe(0)
  })
  beforeEach(() => {
    motionPolicy.spatial = true
    fileMocks.enabled = undefined
    fileMocks.files = []
    fileMocks.pending = false
    fileMocks.failed = () => false
    fileMocks.refetch.mockReset()
    fileMocks.reads = 0
    fileMocks.viewArtifact.mockReset()
    appMocks.apps = []
    appMocks.failed = false
    appMocks.retry.mockReset()
    appMocks.navigate.mockReset()
    appMocks.requestManager.mockReset()
    workflowMocks.openWorkflowTarget.mockReset()
    workflowMocks.setAutomationsStatus("success")
    workflowMocks.setRecipesStatus("success")
    workflowMocks.refetchAutomations.mockReset()
    workflowMocks.refetchRecipes.mockReset()
    mockOnClose.mockReset()
    mockSetActiveThreadId.mockReset()
    mockRegisterThreadMetadata.mockReset()
    mockFocusMainInput.mockReset()
    mockTrack.mockReset()
    mockSetPendingMemory.mockReset()
    mockRequestThreadView.mockReset()
    mockRequestSettings.mockReset()
    mockSetSettingsSurfaceTab.mockReset()
    mockThreadSearchState.sessions = []
    mockThreadSearchState.agents = []
    mockThreadSearchState.settledQuery = undefined
    mockThreadSearchState.isEnabled = true
    mockThreadSearchState.isPending = false
    mockExtraSettingsItems.length = 0
    enabledFlags.clear()
    threadSearchSignals.setActiveThreadId(null)
    mockLoadedThreads.sessions = []
    mockLoadedThreads.agents = []
    activeGraph.kgID = ""
    directoryMocks.agents = []
    directoryMocks.hasNextPage = false
    directoryMocks.isError = false
    directoryMocks.hasMoreSessions = false
    directoryMocks.fetchNextPage.mockReset()
    directoryMocks.retry.mockReset()
    directoryMocks.fetchMoreSessions.mockReset()
    mockThreadSearchState.hasNextPage = false
    mockThreadSearchState.isFetching = false
    mockThreadSearchState.queryAccessor = undefined
    mockThreadSearchState.isError = false
    mockThreadSearchState.refetch.mockReset()
    mockThreadSearchState.fetchNextPage.mockReset()
    mockUnifiedSearchState.search.mockClear()
    mockUnifiedSearchState.clear.mockClear()
    mockUnifiedSearchState.memories = []
    mockUnifiedSearchState.searchTerm = null
    mockUnifiedSearchState.isSearching = false

    HTMLElement.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    delete document.documentElement.dataset.interfaceMotion
    delete document.documentElement.dataset.interfaceInput
  })

  it.each(["Enter", "ArrowDown", "ArrowUp", "Escape"])(
    "leaves %s to the IME when only keyCode 229 signals composition",
    async (key) => {
      const dismiss = vi.fn()
      render(() => (
        <QuickSearch
          isOpen
          presentation="header"
          onClose={mockOnClose}
          onDismiss={dismiss}
        />
      ))
      await Promise.resolve()
      const input = searchInput()
      fireEvent.input(input, { target: { value: "chats" } })
      flush()
      const handled = !fireEvent.keyDown(input, { key, keyCode: 229 })
      flush()

      expect(handled).toBe(false)
      expect(dismiss).not.toHaveBeenCalled()
      expect(mockOnClose).not.toHaveBeenCalled()
      expect(mockSetActiveThreadId).not.toHaveBeenCalled()
      fireEvent.keyDown(input, { key: "Enter" })
      flush()
      expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-1")
    }
  )

  it("consumes held Enter after focus returns to search and waits for a fresh press", async () => {
    render(() => <QuickSearch isOpen onClose={mockOnClose} />)
    await Promise.resolve()
    const input = searchInput()
    fireEvent.input(input, { target: { value: "chats" } })
    flush()
    input.focus()
    expect(fireEvent.keyDown(input, { key: "Enter", repeat: true })).toBe(false)
    flush()
    expect(mockOnClose).not.toHaveBeenCalled()
    expect(mockSetActiveThreadId).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: "ArrowDown", repeat: true })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-2")
    expect(mockOnClose).toHaveBeenCalledOnce()
  })

  it("opens the top agent result when Enter is pressed", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "chats" } })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-1")
    expect(mockRegisterThreadMetadata).toHaveBeenCalledWith(mockSessions[0], [])
    expect(mockRequestThreadView).toHaveBeenCalledOnce()
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(mockFocusMainInput).toHaveBeenCalledWith({
      allowStealFromEditable: true,
    })
  })

  it("lists the main agent as Ditto, the name the sidebar shows", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "ditto" } })
    flush()

    expect(
      screen.getByRole("option", { name: /^Ditto(?! (Features|Debug))/ })
    ).toBe(screen.getAllByRole("option")[0])
    expect(screen.queryByText("Main Agent")).toBeNull()
  })

  describe("the main agent's own thread", () => {
    const spaceKgID = "app_team_owner"
    const mainSession = (id: string, kgID = "") => ({
      id,
      agentId: id,
      threadKind: "main",
      kgID,
      title: "Main Agent",
      type: "chat",
      status: "active",
      createdAt: "2026-05-01T12:00:00.000Z",
      updatedAt: "2026-05-02T12:00:00.000Z",
    })
    const agentOptions = () =>
      within(screen.getByRole("listbox", { name: /^Agents/ })).getAllByRole(
        "option"
      )
    const openPicker = async (id: string, kgID = "") => {
      const session = mainSession(id, kgID)
      activeGraph.kgID = kgID
      mockLoadedThreads.sessions = [session] as never
      threadSearchSignals.setActiveThreadId(id === "main" ? null : id)
      render(() => (
        <QuickSearch
          isOpen
          onClose={mockOnClose}
          sections={["agents"]}
          showAgentsWhenEmpty
        />
      ))
      await Promise.resolve()
      flush()
      return session
    }

    it.each([
      ["personal", "main", "", null],
      ["a Space", `main:${spaceKgID}`, spaceKgID, `main:${spaceKgID}`],
    ])("is one Ditto row in %s", async (_where, id, kgID, opens) => {
      await openPicker(id, kgID)

      const rows = agentOptions()
      expect(rows[0]).toHaveTextContent("DittoAll conversations")
      expect(rows[0]).toHaveAttribute("aria-current", "true")
      expect(
        rows.filter((row) => row.getAttribute("aria-current") === "true")
      ).toHaveLength(1)
      expect(screen.queryByText("Main Agent")).toBeNull()
      // Every other chat is still listed.
      expect(rows).toHaveLength(mockSessions.length + 1)

      fireEvent.click(rows[0])
      flush()
      expect(mockSetActiveThreadId.mock.lastCall?.[0]).toBe(opens)
    })

    it("is found as Ditto by its stored name too", async () => {
      const session = await openPicker("main")
      mockThreadSearchState.settledQuery = "main"
      mockThreadSearchState.sessions = [session] as never
      fireEvent.input(searchInput(), { target: { value: "main" } })
      threadSearchSignals.bump()
      flush()

      expect(agentOptions()).toHaveLength(1)
      expect(agentOptions()[0]).toHaveTextContent("DittoAll conversations")
    })

    it("does not show Ditto when only another chat matches", async () => {
      await openPicker("main")
      mockThreadSearchState.settledQuery = "invoice"
      mockThreadSearchState.sessions = [
        {
          id: "invoice-chat",
          agentId: "main",
          title: "Invoice questions",
          type: "chat",
          updatedAt: "2026-05-02T12:00:00.000Z",
        },
      ] as never
      mockThreadSearchState.agents = [
        {
          id: "main",
          kind: "main",
          name: "Main Agent",
          mainThreadId: "main",
          kgId: "",
          status: "active",
          metadata: {},
        },
      ]
      fireEvent.input(searchInput(), { target: { value: "invoice" } })
      threadSearchSignals.bump()
      flush()

      expect(agentOptions()).toHaveLength(1)
      expect(agentOptions()[0]).toHaveTextContent("Invoice questions")
    })
  })

  describe("the chat picker before any typing", () => {
    const agent = (id: string, name: string, extra = {}) => ({
      id,
      kind: "chat",
      name,
      mainThreadId: `${id}-main`,
      kgId: "",
      status: "active",
      pinned: false,
      lastActivityAt: "2026-04-01T12:00:00.000Z",
      createdAt: "2026-04-01T12:00:00.000Z",
      updatedAt: "2026-04-01T12:00:00.000Z",
      metadata: {},
      ...extra,
    })
    const options = () => screen.getAllByRole("option")
    const highlighted = () =>
      options().filter((row) => row.classList.contains("is-highlighted"))
    const openPicker = async () => {
      render(() => (
        <QuickSearch
          isOpen
          onClose={mockOnClose}
          sections={["agents"]}
          showAgentsWhenEmpty
        />
      ))
      await Promise.resolve()
      flush()
    }

    it("lists agents whose chats are not loaded, without Router endpoints", async () => {
      mockLoadedThreads.sessions = [
        {
          id: "operator-side-chat",
          agentId: "operator",
          title: "Operator side chat",
          type: "chat",
          updatedAt: "2026-05-02T12:00:00.000Z",
        },
      ] as never
      directoryMocks.agents = [
        agent("main", "Main Agent", { kind: "main", mainThreadId: "main" }),
        agent("computer", "Computer"),
        agent("operator", "Operator"),
        agent("thread-owner", "Loaded twice", { mainThreadId: "thread-1" }),
        agent("old", "Archived one", { status: "archived" }),
        agent("inference:work", "Work endpoint"),
      ]
      await openPicker()

      expect(options()).toHaveLength(mockSessions.length + 4)
      expect(screen.getByRole("option", { name: /^Computer/ })).toBeVisible()
      expect(
        screen.getByRole("option", { name: /^Operator(?! side)/ })
      ).toBeVisible()
      for (const hidden of ["Main Agent", "Loaded twice", "Archived one"])
        expect(screen.queryByText(hidden)).toBeNull()
      expect(screen.queryByText("Work endpoint")).toBeNull()
      fireEvent.click(screen.getByRole("option", { name: /^Computer/ }))
      flush()
      expect(mockSetActiveThreadId).toHaveBeenCalledWith("computer-main")
    })

    it("highlights only the open chat, and then the row the arrows reach", async () => {
      threadSearchSignals.setActiveThreadId("thread-2")
      await openPicker()
      const open = document.getElementById("quick-search-thread-thread-2")!
      expect(highlighted()).toEqual([open])
      expect(open).toHaveAttribute("aria-current", "true")

      fireEvent.keyDown(searchInput(), { key: "ArrowDown" })
      flush()
      expect(highlighted()).toHaveLength(1)
      expect(highlighted()[0]).not.toBe(open)
      expect(open).toHaveAttribute("aria-current", "true")
    })

    it("reads on past pages that add nothing to the list", async () => {
      directoryMocks.hasMoreSessions = true
      directoryMocks.fetchMoreSessions.mockImplementation(async () => {
        if (directoryMocks.fetchMoreSessions.mock.calls.length < 3) return
        directoryMocks.hasMoreSessions = false
        mockLoadedThreads.sessions = [
          {
            id: "older-chat",
            title: "Older chat",
            type: "chat",
            updatedAt: "2026-01-02T12:00:00.000Z",
          },
        ] as never
        directoryMocks.bump()
      })
      await openPicker()

      fireEvent.click(screen.getByRole("button", { name: "Load more agents" }))
      expect(await screen.findByText("Older chat")).toBeVisible()
      expect(directoryMocks.fetchMoreSessions).toHaveBeenCalledTimes(3)
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /more agents/ })).toBeNull()
      )
    })

    it("keeps the list where it is when more rows load", async () => {
      const scrolled = vi.mocked(HTMLElement.prototype.scrollIntoView)
      const nextFrame = () =>
        new Promise((resolve) => requestAnimationFrame(resolve))
      directoryMocks.hasNextPage = true
      directoryMocks.fetchNextPage.mockImplementation(async () => {
        directoryMocks.hasNextPage = false
        directoryMocks.agents = [agent("computer", "Computer")]
        directoryMocks.bump()
      })
      await openPicker()
      await nextFrame()
      scrolled.mockClear()

      fireEvent.click(screen.getByRole("button", { name: "Load more agents" }))
      expect(await screen.findByText("Computer")).toBeVisible()
      await nextFrame()
      expect(scrolled).not.toHaveBeenCalled()

      // Moving the selection, or typing, still brings its row into view.
      fireEvent.keyDown(searchInput(), { key: "ArrowDown" })
      flush()
      await nextFrame()
      expect(scrolled).toHaveBeenCalledTimes(1)
      fireEvent.input(searchInput(), { target: { value: "ditto" } })
      flush()
      await nextFrame()
      expect(scrolled.mock.calls.length).toBeGreaterThan(1)
    })

    it("says when the agents could not be loaded, and retries", async () => {
      directoryMocks.isError = true
      directoryMocks.retry.mockImplementation(async () => {
        directoryMocks.isError = false
        directoryMocks.agents = [agent("computer", "Computer")]
        directoryMocks.bump()
      })
      await openPicker()
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't load your agents."
      )
      fireEvent.click(screen.getByRole("button", { name: "Load more agents" }))
      expect(await screen.findByText("Computer")).toBeVisible()
      expect(screen.queryByRole("alert")).toBeNull()
    })
  })

  it("moves through agent results with ArrowDown before Enter", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "chats" } })
    flush()
    fireEvent.keyDown(input, { key: "ArrowDown" })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-2")
    expect(mockRequestThreadView).toHaveBeenCalledOnce()
    expect(mockFocusMainInput).toHaveBeenCalledWith({
      allowStealFromEditable: true,
    })
  })

  it("moves backward through results with ArrowUp", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "ditto" } })
    flush()
    fireEvent.keyDown(input, { key: "ArrowUp" })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-2")
  })

  it("does not duplicate Search-card sessions in global agent results", async () => {
    const searchCard = {
      id: "search-session-1",
      title: "Hidden Search Card",
      type: "chat",
      updatedAt: "2026-08-21T12:00:00.000Z",
      metadata: { searchCard: { version: 1, state: "active" } },
    } as (typeof mockSessions)[number]
    mockThreadSearchState.sessions = [searchCard]
    mockSessions.push(searchCard)
    try {
      render(() => (
        <QuickSearch
          isOpen={true}
          onClose={mockOnClose}
          showAgentsWhenEmpty={true}
        />
      ))
      await Promise.resolve()

      // Empty picker lists loaded sidebar sessions.
      expect(screen.getByText("Ditto Features")).toBeInTheDocument()
      expect(screen.queryByText("Hidden Search Card")).toBeNull()

      // Server metadata search results.
      fireEvent.input(searchInput(), {
        target: { value: "Hidden Search Card" },
      })
      flush()
      expect(screen.queryByText("Hidden Search Card")).toBeNull()
    } finally {
      mockSessions.pop()
    }
  })

  it("exposes results as listbox options and announces the count", async () => {
    workflowMocks.automations = [
      {
        id: "auto-1",
        name: "Models digest",
        status: "active",
        executionMode: "agentic",
        recipeId: "",
        updatedAt: "2026-10-01T00:00:00Z",
      },
    ]
    try {
      render(() => <QuickSearch isOpen onClose={mockOnClose} />)
      await Promise.resolve()
      const count = screen.getByTestId("quick-search-result-count")
      expect(searchInput()).toHaveAttribute("aria-expanded", "false")
      expect(searchInput()).not.toHaveAttribute("aria-controls")
      expect(count).toBeEmptyDOMElement()

      fireEvent.input(searchInput(), { target: { value: "models" } })
      flush()
      const options = screen.getAllByRole("option")
      expect(options.length).toBeGreaterThan(1)
      expect(searchInput()).toHaveAttribute("aria-expanded", "true")
      expect(count).toHaveAttribute("role", "status")
      await vi.waitFor(() =>
        expect(count).toHaveTextContent(`${options.length} results`)
      )

      // The input controls exactly the listboxes on screen, in order.
      const listboxes = screen.getAllByRole("listbox")
      expect(searchInput().getAttribute("aria-controls")?.split(" ")).toEqual(
        listboxes.map((listbox) => listbox.id)
      )
      expect(
        screen.getByRole("listbox", { name: "Workflows (1)" })
      ).toContainElement(screen.getByRole("option", { name: /Models digest/ }))
      for (const listbox of listboxes)
        expect(listbox.querySelector("button:not([role='option'])")).toBeNull()

      const selected = () =>
        screen.getAllByRole("option", { selected: true }).map((row) => row.id)
      expect(selected()).toEqual([options[0].id])
      fireEvent.keyDown(searchInput(), { key: "ArrowDown" })
      flush()
      expect(selected()).toEqual([options[1].id])
      expect(searchInput()).toHaveAttribute(
        "aria-activedescendant",
        options[1].id
      )
    } finally {
      workflowMocks.automations = []
    }
  })

  it("holds the result count until every section has settled", async () => {
    vi.useFakeTimers()
    workflowMocks.setRecipesStatus("pending")
    render(() => <QuickSearch isOpen onClose={mockOnClose} />)
    fireEvent.input(searchInput(), { target: { value: "models" } })
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    const count = screen.getByTestId("quick-search-result-count")
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0)
    expect(count).toBeEmptyDOMElement()

    workflowMocks.setRecipesStatus("success")
    flush()
    expect(count).toHaveTextContent(/^\d+ results?$/)
  })

  it("finds workflows by name and opens the selected one", async () => {
    workflowMocks.automations = [
      {
        id: "auto-1",
        name: "Weekly invoice digest",
        status: "active",
        executionMode: "agentic",
        recipeId: "",
        updatedAt: "2026-10-01T00:00:00Z",
      },
    ]
    workflowMocks.recipes = [
      {
        id: "recipe-1",
        name: "Invoice triage",
        status: "active",
        updatedAt: "2026-09-01T00:00:00Z",
      },
      {
        id: "recipe-2",
        name: "Lead sync",
        status: "active",
        updatedAt: "2026-11-01T00:00:00Z",
      },
    ]
    try {
      render(() => <QuickSearch isOpen onClose={mockOnClose} />)
      await Promise.resolve()
      // Nothing is fetched until a term is typed.
      expect(workflowMocks.automationsEnabled?.()).toBe(false)
      expect(workflowMocks.recipesEnabled?.()).toBe(false)

      fireEvent.input(searchInput(), { target: { value: "invoice" } })
      flush()
      expect(workflowMocks.automationsEnabled?.()).toBe(true)
      expect(workflowMocks.recipesEnabled?.()).toBe(true)
      const section = screen.getByRole("region", { name: "Workflows" })
      expect(section).toHaveTextContent("Workflows (2)")
      expect(section).toHaveTextContent("Invoice triage")
      expect(section).toHaveTextContent("Weekly invoice digest")
      expect(section).not.toHaveTextContent("Lead sync")

      // Enter opens the top result: the name that starts with the term.
      fireEvent.keyDown(searchInput(), { key: "Enter" })
      flush()
      expect(workflowMocks.openWorkflowTarget).toHaveBeenCalledWith({
        recipeId: "recipe-1",
      })
      expect(mockOnClose).toHaveBeenCalledOnce()
      expect(mockTrack).toHaveBeenCalledWith("quick_search", {
        action: "workflow_click",
      })

      fireEvent.click(
        screen.getByRole("option", { name: /Weekly invoice digest/ })
      )
      flush()
      expect(workflowMocks.openWorkflowTarget).toHaveBeenLastCalledWith({
        automationId: "auto-1",
      })
    } finally {
      workflowMocks.automations = []
      workflowMocks.recipes = []
    }
  })

  it("says workflows are still loading instead of no results (DITTO-2199)", async () => {
    workflowMocks.setAutomationsStatus("pending")
    workflowMocks.setRecipesStatus("pending")
    workflowMocks.recipes = [
      {
        id: "recipe-1",
        name: "Invoice triage",
        status: "active",
        updatedAt: "2026-09-01T00:00:00Z",
      },
    ]
    vi.useFakeTimers()
    try {
      render(() => <QuickSearch isOpen onClose={mockOnClose} />)
      await Promise.resolve()
      fireEvent.input(searchInput(), { target: { value: "invoice" } })
      flush()
      // Past the file-search debounce, so only the workflow lists can hold
      // back the empty state.
      vi.advanceTimersByTime(350)
      flush()
      expect(screen.getByText("Searching workflows…")).toBeVisible()
      expect(screen.queryByTestId("quick-search-empty")).toBeNull()

      // One list answering is not enough: the match may be in the other.
      workflowMocks.setAutomationsStatus("success")
      flush()
      expect(screen.getByText("Searching workflows…")).toBeVisible()
      expect(screen.queryByTestId("quick-search-empty")).toBeNull()

      workflowMocks.setRecipesStatus("success")
      flush()
      expect(screen.queryByText("Searching workflows…")).toBeNull()
      expect(
        screen.getByRole("region", { name: "Workflows" })
      ).toHaveTextContent("Invoice triage")

      // With both lists loaded, a term nothing matches is an honest "none".
      fireEvent.input(searchInput(), { target: { value: "zzqx" } })
      flush()
      vi.advanceTimersByTime(350)
      flush()
      expect(screen.queryByText("Searching workflows…")).toBeNull()
      expect(screen.getByTestId("quick-search-empty")).toBeVisible()
    } finally {
      workflowMocks.recipes = []
    }
  })

  it("offers a retry when a workflow list fails to load (DITTO-2199)", async () => {
    vi.useFakeTimers()
    workflowMocks.setRecipesStatus("error")
    render(() => <QuickSearch isOpen onClose={mockOnClose} />)
    await Promise.resolve()
    fireEvent.input(searchInput(), { target: { value: "invoice" } })
    flush()
    vi.advanceTimersByTime(350)
    flush()
    expect(screen.getByText("Couldn't search workflows.")).toBeVisible()
    expect(screen.queryByTestId("quick-search-empty")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Retry workflows" }))
    expect(workflowMocks.refetchRecipes).toHaveBeenCalledOnce()
    expect(workflowMocks.refetchAutomations).not.toHaveBeenCalled()
  })

  it("finds a connected app by name and opens its manager (DITTO-3540)", async () => {
    const path = "/settings/apps?connect=notion&connectSource=composio"
    appMocks.apps = [
      {
        key: "quick-search-app-composio-notion",
        name: "Notion",
        description: "Pages and databases",
        needsAttention: false,
        target: { path },
      },
      {
        key: "quick-search-app-branded-linear",
        name: "Linear",
        description: "Issues",
        needsAttention: true,
        target: { connectorId: "linear" },
      },
    ]
    render(() => <QuickSearch isOpen onClose={mockOnClose} />)
    await Promise.resolve()
    const input = searchInput()
    expect(appMocks.enabled?.()).toBe(false)

    fireEvent.input(input, { target: { value: "notion" } })
    flush()
    expect(appMocks.enabled?.()).toBe(true)
    expect(screen.getByRole("option", { name: /Notion/ })).toHaveTextContent(
      "Pages and databases"
    )
    fireEvent.keyDown(input, { key: "Enter" })
    expect(appMocks.navigate).toHaveBeenCalledWith(path)
    expect(mockOnClose).toHaveBeenCalledOnce()

    fireEvent.input(input, { target: { value: "linear" } })
    flush()
    const linear = screen.getByRole("option", { name: /Linear/ })
    expect(linear).toHaveTextContent("Needs attention")
    fireEvent.click(linear)
    expect(appMocks.requestManager).toHaveBeenCalledWith({
      connectorId: "linear",
    })
  })

  it("offers a retry when connected apps fail to load", async () => {
    appMocks.failed = true
    render(() => <QuickSearch isOpen onClose={mockOnClose} />)
    await Promise.resolve()
    fireEvent.input(searchInput(), { target: { value: "zzz" } })
    flush()
    expect(screen.queryByTestId("quick-search-empty")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry apps" }))
    expect(appMocks.retry).toHaveBeenCalledOnce()
  })

  it("leaves connected apps out of chat-scoped search", async () => {
    render(() => (
      <QuickSearch isOpen onClose={mockOnClose} sections={["agents"]} />
    ))
    await Promise.resolve()
    fireEvent.input(searchInput(), { target: { value: "ditto" } })
    flush()
    expect(appMocks.enabled?.()).toBe(false)
  })

  it("leaves workflows out of chat-scoped search", async () => {
    workflowMocks.recipes = [
      {
        id: "recipe-1",
        name: "Ditto digest",
        status: "active",
        updatedAt: "2026-09-01T00:00:00Z",
      },
    ]
    try {
      render(() => (
        <QuickSearch isOpen onClose={mockOnClose} sections={["agents"]} />
      ))
      await Promise.resolve()
      fireEvent.input(searchInput(), { target: { value: "ditto" } })
      flush()
      expect(workflowMocks.recipesEnabled?.()).toBe(false)
      expect(screen.queryByRole("region", { name: "Workflows" })).toBeNull()
    } finally {
      workflowMocks.recipes = []
    }
  })

  it("navigates to a settings tab when a settings result is selected", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "preferences" } })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(mockRequestSettings).toHaveBeenCalledExactlyOnceWith("preferences")
    expect(mockSetSettingsSurfaceTab).not.toHaveBeenCalled()
    expect(mockOnClose).toHaveBeenCalledOnce()
  })

  // Friends is a page of its own. Setting the tab and then calling
  // requestSettings() opened Friends and immediately reopened Settings when
  // QuickSearch was used from Settings (review on #3934); one call with the
  // tab lets requestSettings route it.
  it("opens Friends with one navigation, never a tab write and a reopen", async () => {
    render(() => (
      <QuickSearch
        isOpen={true}
        onClose={mockOnClose}
        sections={["settings"]}
      />
    ))
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "contacts" } })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(mockRequestSettings).toHaveBeenCalledExactlyOnceWith("friends")
    expect(mockSetSettingsSurfaceTab).not.toHaveBeenCalled()
  })

  it("keeps chat search scoped while global search still offers features", async () => {
    const [chatsOnly, setChatsOnly] = createSignal(true)
    render(() => (
      <QuickSearch
        isOpen
        presentation="header"
        onClose={mockOnClose}
        sections={chatsOnly() ? ["agents"] : undefined}
      />
    ))
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "image" } })
    flush()
    expect(screen.queryByText("Features")).not.toBeInTheDocument()
    fireEvent.keyDown(searchInput(), { key: "Enter" })
    flush()
    expect(mockOnClose).not.toHaveBeenCalled()
    expect(mockFocusMainInput).not.toHaveBeenCalled()

    setChatsOnly(false)
    flush()
    // The capability manifest loads when global search opens (DITTO-2802).
    expect(await screen.findByText("Features")).toBeVisible()
  })

  describe("opening a feature result", () => {
    const openFeature = async (query: string, title: string) => {
      render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
      await Promise.resolve()
      fireEvent.input(searchInput(), { target: { value: query } })
      flush()
      fireEvent.click(await screen.findByText(title))
      flush()
    }

    it("opens the Library page", async () => {
      await openFeature("library", "Library")
      expect(surfaceMocks.applyView).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ surface: "files" }),
        { announce: true }
      )
      expect(mockSetMessage).not.toHaveBeenCalled()
    })

    it("opens the saved messages", async () => {
      await openFeature("library", "Bookmark messages")
      expect(
        surfaceMocks.requestArtifactWorkspaceMode
      ).toHaveBeenCalledExactlyOnceWith("bookmarks")
      expect(surfaceMocks.openModal).toHaveBeenCalledOnce()
    })

    it("goes to the chat for something you ask Ditto to do", async () => {
      surfaceMocks.surface = "settings"
      try {
        await openFeature("generate images", "Generate images")
        expect(mockRequestThreadView).toHaveBeenCalledOnce()
        expect(mockSetMessage).toHaveBeenCalledOnce()
        expect(mockFocusMainInput).toHaveBeenCalled()
      } finally {
        surfaceMocks.surface = "chat"
      }
    })

    it("stays in a temporary chat", async () => {
      surfaceMocks.surface = "temporary"
      try {
        await openFeature("generate images", "Generate images")
        expect(mockSetMessage).toHaveBeenCalledOnce()
        expect(mockRequestThreadView).not.toHaveBeenCalled()
      } finally {
        surfaceMocks.surface = "chat"
      }
    })
  })

  it("removes previous memory rows as soon as the query changes", () => {
    mockUnifiedSearchState.searchTerm = "pricing"
    mockUnifiedSearchState.memories = [
      {
        id: "pricing-memory",
        timestamp: new Date("2026-09-19T12:00:00Z"),
        input: [{ type: "text", content: "Pricing starts at $20" }],
        output: [],
      },
    ]
    render(() => (
      <QuickSearch
        isOpen
        presentation="header"
        onClose={mockOnClose}
        sections={["memories"]}
        initialQuery="pricing"
      />
    ))
    expect(screen.getByText("Pricing starts at $20")).toBeVisible()

    fireEvent.input(searchInput(), { target: { value: "shipping" } })
    flush()
    expect(screen.queryByText("Pricing starts at $20")).not.toBeInTheDocument()
    expect(searchInput()).not.toHaveAttribute("aria-activedescendant")
    expect(mockSetPendingMemory).not.toHaveBeenCalled()
  })

  it("keeps server contact-handle matches even when the title does not match", async () => {
    mockThreadSearchState.sessions = [
      {
        id: "contact-thread",
        title: "Family Chat",
        type: "external",
        updatedAt: "2026-05-02T12:00:00.000Z",
      },
    ]
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "@peyton" } })
    flush()

    expect(screen.getByText("Family Chat")).toBeInTheDocument()
  })

  it("does not run memory content search for default agent/contact input", async () => {
    vi.useFakeTimers()
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "aaliyah_legacy_handle" } })
    flush()
    vi.advanceTimersByTime(350)

    expect(mockUnifiedSearchState.search).not.toHaveBeenCalled()
  })

  it("runs memory content search after the explicit global memory action", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    fireEvent.input(searchInput(), {
      target: { value: "aaliyah_legacy_handle" },
    })
    flush()

    expect(mockUnifiedSearchState.search).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Search memories" }))
    flush()

    expect(mockUnifiedSearchState.search).toHaveBeenCalledWith(
      "aaliyah_legacy_handle"
    )
  })

  it.each([0, 1])(
    "returns focus from Search memories only for keyboard activation (detail %i)",
    async (detail) => {
      render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
      await Promise.resolve()
      const input = searchInput()
      fireEvent.input(input, { target: { value: "Incident 37" } })
      flush()
      const button = screen.getByRole("button", { name: "Search memories" })
      button.focus()
      fireEvent.click(button, { detail })
      flush()
      expect(button).not.toBeInTheDocument()
      expect(input).toHaveValue("Incident 37")
      if (detail === 0) expect(input).toHaveFocus()
      else expect(input).not.toHaveFocus()
    }
  )

  // DITTO-1772: the palette said "No results found" for a word the user had
  // just sent, because memory content had not been searched at all.
  it("does not claim no results before memory content was searched", async () => {
    vi.useFakeTimers()
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "zqteal" } })
    flush()
    // Past the file-search debounce, so the empty state is allowed to render.
    vi.advanceTimersByTime(350)
    flush()

    expect(mockUnifiedSearchState.search).not.toHaveBeenCalled()
    expect(screen.queryByText("No results found")).not.toBeInTheDocument()
    expect(screen.getByTestId("quick-search-empty")).toHaveTextContent(
      "Press Enter or choose Search memories"
    )
  })

  it("searches memory content when Enter has nothing else to open", async () => {
    vi.useFakeTimers()
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "zqteal" } })
    flush()
    // Past the file-search debounce, so the empty state is allowed to render.
    vi.advanceTimersByTime(350)
    flush()
    fireEvent.keyDown(searchInput(), { key: "Enter" })
    flush()

    expect(mockUnifiedSearchState.search).toHaveBeenCalledWith("zqteal")
    expect(mockOnClose).not.toHaveBeenCalled()
  })

  it("reports no results once memory content was searched", async () => {
    vi.useFakeTimers()
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "zqteal" } })
    flush()
    // Past the file-search debounce, so the empty state is allowed to render.
    vi.advanceTimersByTime(350)
    flush()
    mockUnifiedSearchState.searchTerm = "zqteal"
    fireEvent.click(screen.getByRole("button", { name: "Search memories" }))
    flush()

    expect(screen.getByText("No results found")).toBeInTheDocument()
  })

  it("runs memory content search for explicit memory search mode", async () => {
    vi.useFakeTimers()
    render(() => (
      <QuickSearch
        isOpen={true}
        onClose={mockOnClose}
        sections={["memories"]}
      />
    ))
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "aaliyah_legacy_handle" } })
    flush()
    await vi.runOnlyPendingTimersAsync()

    expect(mockUnifiedSearchState.search).toHaveBeenCalledWith(
      "aaliyah_legacy_handle"
    )
  })

  it("shows distinct imported message excerpts and opens the unchanged memory", async () => {
    const memory = (id: string, body: string): Memory => ({
      id,
      timestamp: new Date("2026-09-19T12:00:00Z"),
      source: "chat:telegram:group",
      sourceContext: "Launch crew",
      input: [
        {
          type: "text",
          content:
            '[telegram conversation="Launch crew" · 2026-09-19 12:00; conversation title is context, never an author]',
        },
      ],
      output: [
        {
          type: "text",
          content: `author="Maya Chen" | provider_user_id="12345" | direction=peer | message=${JSON.stringify(body)}`,
        },
      ],
    })
    const first = memory("import-1", "Pricing starts at $20")
    mockUnifiedSearchState.searchTerm = "pricing"
    mockUnifiedSearchState.memories = [
      first,
      memory("import-2", "Pricing includes team seats"),
    ]
    render(() => (
      <QuickSearch
        isOpen={true}
        onClose={mockOnClose}
        sections={["memories"]}
        initialQuery="pricing"
      />
    ))
    await Promise.resolve()
    expect(screen.getByText("Pricing starts at $20")).toBeVisible()
    expect(screen.getByText("Pricing includes team seats")).toBeVisible()
    expect(
      screen.getAllByText("Telegram · Launch crew · Maya Chen")
    ).toHaveLength(2)
    expect(screen.queryByText(/provider_user_id/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByText("Pricing starts at $20"))
    flush()
    expect(mockSetPendingMemory).toHaveBeenCalledWith(first)
    expect(first.output![0].content).toContain("provider_user_id")
  })

  it("leaves Ditto Code tasks and the Ditto Code agents out of agent results", async () => {
    const agent = (id: string, name: string, metadata = {}) => ({
      id,
      kind: "chat" as const,
      name,
      mainThreadId: `${id}-main`,
      kgId: "",
      status: "active" as const,
      pinned: false,
      threadCount: 1,
      lastActivityAt: "2026-05-02T12:00:00.000Z",
      metadata,
      connections: [],
    })
    mockThreadSearchState.sessions = [
      {
        id: "external:inference-task",
        title: "ditto-code task: add a smoke test",
        type: "external",
        updatedAt: "2026-05-02T12:00:00.000Z",
        agentId: "agent-code-endpoint",
        metadata: {
          codeTask: { jobId: "job-1" },
          inference: { slug: "ditto-code", systemKind: "ditto-code" },
        },
      },
      {
        id: "thread-control",
        title: "ditto-code review notes",
        type: "chat",
        updatedAt: "2026-05-01T12:00:00.000Z",
      },
    ] as (typeof mockSessions)[number][]
    mockThreadSearchState.agents = [
      agent("agent-code-endpoint", "Code endpoint"),
      agent("agent-code-inference", "inference:ditto-code", {
        inference: { systemKind: "ditto-code" },
      }),
      agent("agent-source-collision", "ditto-code", { source: "ditto-code" }),
      agent("agent-control", "ditto-code fans"),
    ]
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "ditto-code" } })
    flush()

    expect(screen.getByText("ditto-code review notes")).toBeInTheDocument()
    expect(screen.getByText("ditto-code fans")).toBeInTheDocument()
    expect(screen.queryByText("ditto-code task: add a smoke test")).toBeNull()
    expect(screen.queryByText("Code endpoint")).toBeNull()
    expect(screen.queryByText("inference:ditto-code")).toBeNull()
    // A reserved source/name alone is not a Code identity.
    expect(screen.getByText("ditto-code")).toBeInTheDocument()
  })

  it("renders and opens standalone agent search matches", async () => {
    mockThreadSearchState.agents = [
      {
        id: "agent-standalone",
        kind: "chat",
        name: "Standalone Research",
        mainThreadId: "thread-standalone",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: "2026-05-02T12:00:00.000Z",
        metadata: {},
        connections: [],
      },
    ]
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "research" } })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-standalone")
    expect(mockRegisterThreadMetadata).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "thread-standalone",
        title: "Standalone Research",
        agentId: "agent-standalone",
      }),
      mockThreadSearchState.agents
    )
  })

  it("registers selected server metadata before close clears search state", async () => {
    const oldSession = {
      id: "old-contact",
      title: "Aaliyah Ledger Old Telegram",
      type: "external",
      updatedAt: "2026-05-02T12:00:00.000Z",
    }
    const oldAgent = {
      id: "agent-old-contact",
      kind: "connector",
      name: "Aaliyah Ledger",
      mainThreadId: "old-contact",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: "2026-05-02T12:00:00.000Z",
      metadata: {},
      connections: [],
    }
    mockThreadSearchState.sessions = [oldSession]
    mockThreadSearchState.agents = [oldAgent]
    const closeAndClear = vi.fn(() => {
      mockThreadSearchState.sessions = []
      mockThreadSearchState.agents = []
      mockOnClose()
    })
    render(() => <QuickSearch isOpen={true} onClose={closeAndClear} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "aaliyah_legacy_handle" } })
    flush()
    fireEvent.click(
      screen.getByRole("option", { name: /Aaliyah Ledger Old Telegram/ })
    )
    flush()

    expect(closeAndClear).toHaveBeenCalledOnce()
    expect(mockRegisterThreadMetadata).toHaveBeenCalledWith(oldSession, [
      oldAgent,
    ])
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("old-contact")
  })

  it("shows each external chat's photo or app icon instead of a bot (DITTO-2380)", async () => {
    avatarMocks.fetch.mockImplementation(async (url: unknown) => {
      const path =
        typeof url === "function" ? (url as (uid: string) => string)("u") : url
      return String(path).includes("user:1")
        ? { ok: new Blob(["photo"]) }
        : { err: avatarMocks.missing }
    })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pranav")
    const session = (
      id: string,
      title: string,
      metadata: Record<string, string> | null,
      agentId?: string
    ) => ({
      id,
      title,
      type: "external",
      updatedAt: "2026-11-05T12:00:00.000Z",
      metadata,
      agentId,
    })
    mockThreadSearchState.sessions = [
      session("tg-dm", "Pranav | Leadpoet", {
        provider: "telegram",
        threadId: "user:1",
      }),
      session("tg-group", "BF x Leadpoet x Ditto", {
        provider: "telegram",
        threadId: "chat:2",
      }),
      session("dc", "Leadpoet Discord", { provider: "discord" }),
      session("gm", "Leadpoet GroupMe", null, "agent-gm"),
      session("mcp", "Leadpoet MCP", null),
      session("mcp-ditto", "Leadpoet claude.ai", null, "agent-mcp"),
    ] as unknown as typeof mockSessions
    mockThreadSearchState.agents = [
      {
        id: "agent-gm",
        kind: "connector",
        name: "Leadpoet GroupMe",
        mainThreadId: "gm",
        kgId: "",
        status: "active",
        metadata: { provider: "groupme" },
      } as (typeof mockThreadSearchState.agents)[number],
      {
        id: "agent-mcp",
        kind: "external",
        name: "claude.ai",
        mainThreadId: "mcp-ditto",
        kgId: "",
        status: "active",
        metadata: { provider: "ditto" },
      } as (typeof mockThreadSearchState.agents)[number],
    ]
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()
    fireEvent.input(searchInput(), { target: { value: "leadp" } })
    flush()

    const avatarOf = (name: RegExp) =>
      screen
        .getByRole("option", { name })
        .querySelector<HTMLElement>('[data-testid="external-chat-avatar"]')
    await vi.waitFor(() =>
      expect(avatarOf(/Pranav/)?.dataset.avatar).toBe("photo")
    )
    expect(
      avatarOf(/Pranav/)?.querySelector('img[src="blob:pranav"]')
    ).not.toBeNull()
    expect(avatarOf(/Pranav/)?.dataset.provider).toBe("telegram")
    expect(avatarOf(/BF x Leadpoet/)?.dataset.avatar).toBe("app")
    expect(avatarOf(/BF x Leadpoet/)?.dataset.provider).toBe("telegram")
    expect(avatarOf(/Leadpoet Discord/)?.dataset.provider).toBe("discord")
    expect(avatarOf(/Leadpoet GroupMe/)?.dataset.provider).toBe("groupme")
    // No known app: keep the existing bot chip rather than a blank tile.
    expect(avatarOf(/Leadpoet MCP/)).toBeNull()
    expect(avatarOf(/Leadpoet claude\.ai/)).toBeNull()
  })

  it("uses loaded agent metadata for external avatars in the empty-query picker", async () => {
    avatarMocks.fetch.mockResolvedValue({ err: avatarMocks.missing })
    mockLoadedThreads.sessions = [
      {
        id: "picker-tg",
        title: "Picker Telegram Chat",
        type: "external",
        status: "active",
        updatedAt: "2026-11-05T12:00:00.000Z",
        metadata: null,
        agentId: "agent-picker-tg",
      },
    ]
    mockLoadedThreads.agents = [
      {
        id: "agent-picker-tg",
        kind: "connector",
        name: "Picker Telegram Chat",
        mainThreadId: "picker-tg",
        kgId: "",
        status: "active",
        metadata: { provider: "telegram" },
      },
    ]
    render(() => (
      <QuickSearch
        isOpen={true}
        onClose={mockOnClose}
        sections={["agents"]}
        showAgentsWhenEmpty
      />
    ))
    await Promise.resolve()
    flush()

    const avatar = screen
      .getByRole("option", { name: /Picker Telegram Chat/ })
      .querySelector<HTMLElement>('[data-testid="external-chat-avatar"]')
    expect(avatar?.dataset.provider).toBe("telegram")
  })

  it("offers a focused retry instead of an empty result for a failed agent search", async () => {
    mockThreadSearchState.isError = true
    mockThreadSearchState.settledQuery = "incident"
    mockThreadSearchState.refetch.mockImplementation(() => {
      mockThreadSearchState.isError = false
      threadSearchSignals.bump()
    })
    render(() => (
      <QuickSearch
        isOpen
        onClose={mockOnClose}
        sections={["agents"]}
        initialQuery="incident"
      />
    ))
    await new Promise(requestAnimationFrame)
    expect(screen.queryByTestId("quick-search-empty")).toBeNull()
    expect(
      screen.getByText("Could not search this Space. Try again.")
    ).toBeVisible()
    const retry = screen.getByRole("button", { name: "Retry" })
    retry.focus()
    fireEvent.click(retry, { detail: 0 })
    flush()
    expect(mockThreadSearchState.refetch).toHaveBeenCalledOnce()
    expect(searchInput()).toHaveFocus()
    expect(searchInput()).toHaveValue("incident")
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    expect(screen.getByTestId("quick-search-empty")).toBeVisible()
  })

  it("keeps partial agent matches and drops the error when the term changes", async () => {
    mockThreadSearchState.isError = true
    mockThreadSearchState.settledQuery = "incident"
    mockThreadSearchState.sessions = [
      {
        id: "incident",
        title: "Incident 37",
        type: "chat",
        updatedAt: "2026-05-02T12:00:00.000Z",
      },
    ]
    render(() => (
      <QuickSearch
        isOpen
        onClose={mockOnClose}
        sections={["agents"]}
        initialQuery="incident"
      />
    ))
    await new Promise(requestAnimationFrame)
    expect(screen.getByRole("option", { name: /Incident 37/ })).toBeVisible()
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible()
    fireEvent.input(searchInput(), { target: { value: "different" } })
    flush()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("shows search overflow and fetches the next server page", async () => {
    mockThreadSearchState.sessions = [
      {
        id: "contact-thread",
        title: "Family Chat",
        type: "external",
        updatedAt: "2026-05-02T12:00:00.000Z",
      },
    ]
    mockThreadSearchState.hasNextPage = true
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "@peyton" } })
    flush()
    const more = screen.getByRole("button", { name: "Load more agents" })
    more.focus()
    fireEvent.click(more, { detail: 0 })
    flush()

    expect(mockThreadSearchState.fetchNextPage).toHaveBeenCalledOnce()
    expect(input).toHaveFocus()
    mockThreadSearchState.isFetching = true
    threadSearchSignals.bump()
    flush()
    expect(input).toHaveFocus()
    expect(more).toHaveAttribute("aria-busy", "true")
    fireEvent.click(more)
    expect(mockThreadSearchState.fetchNextPage).toHaveBeenCalledOnce()
    mockThreadSearchState.hasNextPage = false
    mockThreadSearchState.isFetching = false
    threadSearchSignals.bump()
    flush()
    expect(more.isConnected).toBe(false)
    expect(input).toHaveFocus()
  })

  it("hides pagination for the previous term while results settle", async () => {
    mockThreadSearchState.hasNextPage = true
    mockThreadSearchState.settledQuery = "family"
    mockThreadSearchState.sessions = [
      {
        id: "family",
        title: "Family Chat",
        type: "chat",
        updatedAt: "2026-05-02T12:00:00.000Z",
      },
    ]
    render(() => (
      <QuickSearch isOpen onClose={mockOnClose} initialQuery="family" />
    ))
    await Promise.resolve()
    const more = screen.getByRole("button", { name: "Load more agents" })
    fireEvent.input(searchInput(), { target: { value: "main" } })
    flush()
    expect(more.isConnected).toBe(false)
  })

  it("does not run thread metadata search when agents are not visible", async () => {
    render(() => (
      <QuickSearch
        isOpen={true}
        onClose={mockOnClose}
        sections={["settings"]}
      />
    ))
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "models" } })
    flush()

    expect(mockThreadSearchState.queryAccessor?.()).toBe("")
    expect(mockThreadSearchState.sessions).toEqual([])
    expect(screen.getByText("Models")).toBeInTheDocument()
  })

  it("embeds header search without modal isolation or a backdrop", async () => {
    render(() => (
      <>
        <button type="button">Page action</button>
        <QuickSearch isOpen presentation="header" onClose={mockOnClose} />
      </>
    ))
    await Promise.resolve()

    const search = screen.getByRole("search", { name: "Search Ditto" })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(search).not.toHaveAttribute("aria-modal")
    expect(search).not.toHaveAttribute("data-modal-root")
    expect(search.querySelector(".quick-search-backdrop")).toBeNull()
    expect(
      screen
        .getByRole("button", { name: "Page action" })
        .closest("[inert], [aria-hidden='true']")
    ).toBeNull()
  })

  it("uses explicit dismissal for header Escape and close", async () => {
    const dismiss = vi.fn()
    render(() => (
      <QuickSearch
        isOpen
        presentation="header"
        onClose={mockOnClose}
        onDismiss={dismiss}
      />
    ))
    await Promise.resolve()

    fireEvent.keyDown(searchInput(), { key: "Escape", isComposing: true })
    flush()
    expect(dismiss).not.toHaveBeenCalled()
    fireEvent.keyDown(searchInput(), { key: "Escape" })
    flush()
    expect(dismiss).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "Close search" }))
    flush()
    expect(dismiss).toHaveBeenCalledTimes(2)
    expect(mockOnClose).not.toHaveBeenCalled()
  })

  it("resizes header results above the mobile keyboard without replacing the field or query", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 844,
      offsetTop: 0,
    })
    vi.stubGlobal("visualViewport", viewport)
    const removeViewportListener = vi.spyOn(viewport, "removeEventListener")
    const disconnect = vi.fn()
    let notifyResize = () => {}
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          notifyResize = () => callback([], this as unknown as ResizeObserver)
        }
        observe = vi.fn()
        unobserve = vi.fn()
        disconnect = disconnect
      }
    )
    let headerBottom = 64
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 0, 390, headerBottom)
    )
    const [open, setOpen] = createSignal(true)
    render(() => (
      <QuickSearch
        isOpen={open()}
        presentation="header"
        onClose={() => setOpen(false)}
      />
    ))
    const search = screen.getByRole("search", { name: "Search Ditto" })
    const input = searchInput()
    const results = search.querySelector(".quick-search-results")
    const availableHeight = () =>
      search.style.getPropertyValue("--app-search-available-height")
    fireEvent.input(input, { target: { value: "ditto" } })
    flush()
    expect(availableHeight()).toBe("768px")

    viewport.height = 420
    viewport.dispatchEvent(new Event("resize"))
    expect(availableHeight()).toBe("344px")

    viewport.offsetTop = 30
    viewport.dispatchEvent(new Event("scroll"))
    expect(availableHeight()).toBe("374px")

    headerBottom = 80
    notifyResize()
    expect(availableHeight()).toBe("358px")
    expect(searchInput()).toBe(input)
    expect(input).toHaveValue("ditto")
    expect(search.querySelector(".quick-search-results")).toBe(results)
    expect(screen.getByText("Ditto Features")).toBeInTheDocument()

    viewport.height = 20
    viewport.offsetTop = 0
    viewport.dispatchEvent(new Event("resize"))
    expect(availableHeight()).toBe("0px")

    setOpen(false)
    flush()
    expect(screen.queryByRole("search")).toBeNull()
    expect(removeViewportListener).toHaveBeenCalledWith(
      "resize",
      expect.any(Function)
    )
    expect(removeViewportListener).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function)
    )
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it("updates available header search height on window resize without VisualViewport", () => {
    vi.stubGlobal("visualViewport", undefined)
    vi.stubGlobal("innerHeight", 800)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 390, 64)
    )
    render(() => (
      <QuickSearch isOpen presentation="header" onClose={mockOnClose} />
    ))
    const search = screen.getByRole("search", { name: "Search Ditto" })
    expect(search.style.getPropertyValue("--app-search-available-height")).toBe(
      "724px"
    )

    vi.stubGlobal("innerHeight", 500)
    window.dispatchEvent(new Event("resize"))
    expect(search.style.getPropertyValue("--app-search-available-height")).toBe(
      "424px"
    )
  })

  it("lets a header result own destination focus instead of restoring the trigger", async () => {
    const dismiss = vi.fn()
    render(() => (
      <QuickSearch
        isOpen
        presentation="header"
        onClose={mockOnClose}
        onDismiss={dismiss}
      />
    ))
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "chats" } })
    flush()
    fireEvent.keyDown(searchInput(), { key: "Enter" })
    flush()
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(dismiss).not.toHaveBeenCalled()
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-1")
    expect(mockFocusMainInput).toHaveBeenCalledWith({
      allowStealFromEditable: true,
    })
  })

  it("closes header search on an outside interaction without blocking the page action", async () => {
    const dismiss = vi.fn()
    const pageAction = vi.fn()
    render(() => (
      <>
        <button type="button" onClick={pageAction}>
          Page action
        </button>
        <QuickSearch
          isOpen
          presentation="header"
          onClose={mockOnClose}
          onDismiss={dismiss}
        />
      </>
    ))
    await Promise.resolve()

    const button = screen.getByRole("button", { name: "Page action" })
    fireEvent.pointerDown(button)
    flush()
    fireEvent.click(button)
    flush()
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(dismiss).not.toHaveBeenCalled()
    expect(pageAction).toHaveBeenCalledOnce()
  })

  it("retains header result nodes through pointer exit while queries and keyboard interaction stop", async () => {
    vi.useFakeTimers()
    fileMocks.files = [
      {
        id: "brief-7",
        agentId: "research",
        title: "Research brief",
        path: "research/brief.md",
        fileType: "markdown",
      },
    ]
    const [open, setOpen] = createSignal(true)
    const view = render(() => (
      <header class="shell-header" style={{ "--app-motion-state": "190ms" }}>
        <QuickSearch
          isOpen={open()}
          presentation="header"
          initialQuery="research"
          sections={["files"]}
          onClose={() => setOpen(false)}
        />
      </header>
    ))
    await Promise.resolve()
    const search = screen.getByRole("search")
    const input = searchInput()
    const row = screen.getByRole("option", {
      name: "Research brief research/brief.md",
    })
    expect(fileMocks.enabled?.()).toBe(true)
    setOpen(false)
    flush()
    expect(view.container.querySelector(".quick-search")).toBe(search)
    expect(row.isConnected).toBe(true)
    expect(input).toHaveValue("research")
    expect(search).toHaveAttribute("data-closing", "true")
    expect(search).toHaveAttribute("inert")
    expect(search).toHaveAttribute("aria-hidden", "true")
    expect(fileMocks.enabled?.()).toBe(false)
    expect(mockUnifiedSearchState.clear).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(fileMocks.viewArtifact).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(189)
    expect(row.isConnected).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(search.isConnected).toBe(false)
    expect(mockUnifiedSearchState.clear).toHaveBeenCalledOnce()
  })

  it("reopens the retained header field without losing its query or DOM identity", async () => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    render(() => (
      <QuickSearch
        isOpen={open()}
        presentation="header"
        initialQuery="ditto"
        onClose={() => setOpen(false)}
      />
    ))
    await vi.advanceTimersByTimeAsync(20)
    const search = screen.getByRole("search")
    const input = searchInput()
    const row = screen.getByText("Ditto Features")
    setOpen(false)
    flush()
    await vi.advanceTimersByTimeAsync(80)
    setOpen(true)
    flush()
    await vi.advanceTimersByTimeAsync(20)
    expect(screen.getByRole("search")).toBe(search)
    expect(searchInput()).toBe(input)
    expect(input).toHaveValue("ditto")
    expect(document.activeElement).toBe(input)
    expect(screen.getByText("Ditto Features")).toBe(row)
    expect(search).not.toHaveAttribute("data-closing")
    expect(search).not.toHaveAttribute("inert")
    expect(search).not.toHaveAttribute("aria-hidden")
    await vi.advanceTimersByTimeAsync(200)
    expect(input.isConnected).toBe(true)
    expect(mockUnifiedSearchState.clear).not.toHaveBeenCalled()
  })

  it.each(["keyboard", "reduced"])(
    "closes header search immediately for %s motion policy",
    (reason) => {
      motionPolicy.spatial = false
      if (reason === "keyboard")
        document.documentElement.dataset.interfaceInput = reason
      else document.documentElement.dataset.interfaceMotion = reason
      const [open, setOpen] = createSignal(true)
      const view = render(() => (
        <QuickSearch
          isOpen={open()}
          presentation="header"
          initialQuery="ditto"
          onClose={() => setOpen(false)}
        />
      ))
      setOpen(false)
      flush()
      expect(view.container.querySelector(".quick-search")).toBeNull()
      expect(mockUnifiedSearchState.clear).toHaveBeenCalledOnce()
    }
  )

  it.each(["dialog", "surface"] as const)(
    "does not retain the %s presentation on close",
    (presentation) => {
      const [open, setOpen] = createSignal(true)
      const view = render(() => (
        <QuickSearch
          isOpen={open()}
          presentation={presentation}
          initialQuery="ditto"
          onClose={() => setOpen(false)}
        />
      ))
      setOpen(false)
      flush()
      expect(view.container.querySelector(".quick-search")).toBeNull()
      expect(mockUnifiedSearchState.clear).toHaveBeenCalledOnce()
    }
  )

  it("finishes a retained exit immediately if motion becomes reduced", async () => {
    const [open, setOpen] = createSignal(true)
    const view = render(() => (
      <QuickSearch
        isOpen={open()}
        presentation="header"
        initialQuery="ditto"
        onClose={() => setOpen(false)}
      />
    ))
    setOpen(false)
    flush()
    expect(view.container.querySelector("[data-closing='true']")).not.toBeNull()
    motionPolicy.spatial = false
    document.documentElement.dataset.interfaceMotion = "reduced"
    await Promise.resolve()
    expect(view.container.querySelector(".quick-search")).toBeNull()
    expect(mockUnifiedSearchState.clear).toHaveBeenCalledOnce()
  })

  it("cancels deferred header cleanup when the whole search unmounts", async () => {
    vi.useFakeTimers()
    const [open, setOpen] = createSignal(true)
    const view = render(() => (
      <QuickSearch
        isOpen={open()}
        presentation="header"
        initialQuery="ditto"
        onClose={() => setOpen(false)}
      />
    ))
    setOpen(false)
    flush()
    view.unmount()
    await vi.advanceTimersByTimeAsync(250)
    expect(mockUnifiedSearchState.clear).not.toHaveBeenCalled()
  })

  it.each(["Escape", "outside pointer", "outside focus"] as const)(
    "attaches %s dismissal when header search first mounts after opening",
    async (interaction) => {
      const [open, setOpen] = createSignal(false)
      const dismiss = vi.fn(() => setOpen(false))
      const close = vi.fn(() => setOpen(false))
      const pageAction = vi.fn()
      render(() => (
        <>
          <button type="button" onClick={pageAction}>
            Page action
          </button>
          <QuickSearch
            isOpen={open()}
            presentation="header"
            onClose={close}
            onDismiss={dismiss}
          />
        </>
      ))
      expect(screen.queryByRole("search")).toBeNull()
      setOpen(true)
      flush()
      await Promise.resolve()
      const input = searchInput()
      fireEvent.input(input, { target: { value: "ditto" } })
      flush()
      expect(screen.getByText("Ditto Features")).toBeInTheDocument()
      if (interaction === "Escape") {
        motionPolicy.spatial = false
        fireEvent.keyDown(input, { key: "Escape" })
        flush()
        expect(dismiss).toHaveBeenCalledOnce()
        expect(close).not.toHaveBeenCalled()
      } else {
        const outside = screen.getByRole("button", { name: "Page action" })
        if (interaction === "outside pointer") {
          fireEvent.pointerDown(outside)
          flush()
          fireEvent.click(outside)
          flush()
          expect(pageAction).toHaveBeenCalledOnce()
        } else {
          outside.focus()
          flush()
        }
        expect(close).toHaveBeenCalledOnce()
        expect(dismiss).not.toHaveBeenCalled()
      }
      expect(open()).toBe(false)
      expect(screen.queryByRole("search")).toBeNull()
    }
  )

  it("keeps Settings > Connectors first and selected when async agent results arrive", async () => {
    mockExtraSettingsItems.push(
      {
        id: "apps",
        label: "Connectors",
        icon: null,
        aliases: ["Apps & services", "connectors"],
      },
      {
        id: "ditto-mcp",
        label: "Use Ditto in other apps",
        icon: null,
      },
      {
        id: "consoles",
        label: "Admin consoles",
        pageTitle: "Admin & developer consoles",
        icon: null,
        aliases: ["apps"],
      }
    )
    mockThreadSearchState.settledQuery = ""
    mockThreadSearchState.isPending = true
    threadSearchSignals.setActiveThreadId("external:inference-1")

    render(() => <QuickSearch isOpen onClose={mockOnClose} />)
    await Promise.resolve()

    const search = screen.getByRole("search", { name: "Search Ditto" })
    const input = searchInput()
    fireEvent.input(input, { target: { value: "apps" } })
    flush()

    const resultIds = () =>
      Array.from(
        search.querySelectorAll<HTMLElement>(
          "[data-quick-search-result='true']"
        )
      ).map((el) => el.id)

    expect(resultIds().slice(0, 3)).toEqual([
      "quick-search-settings-apps",
      "quick-search-settings-ditto-mcp",
      "quick-search-settings-consoles",
    ])
    expect(search.querySelector("#quick-search-settings-apps")).toHaveAttribute(
      "data-selected",
      "true"
    )

    // Async server thread search finishes with external sessions matching "apps".
    mockThreadSearchState.sessions = [
      {
        id: "external:inference-1",
        title: '{"diff":"apps/platform/dashboard/src/pages/ReviewsPage.tsx"}',
        type: "external",
        updatedAt: "2026-11-01T12:00:00.000Z",
      },
      {
        id: "external:inference-2",
        title: "Ditto feedback, OAuth apps and subnet integration",
        type: "external",
        updatedAt: "2026-10-29T12:00:00.000Z",
      },
    ]
    mockThreadSearchState.settledQuery = "apps"
    mockThreadSearchState.isPending = false
    threadSearchSignals.bump()
    flush()

    // Settings stays ahead of async Agents — zero reflow above Connectors.
    expect(resultIds().slice(0, 5)).toEqual([
      "quick-search-settings-apps",
      "quick-search-settings-ditto-mcp",
      "quick-search-settings-consoles",
      "quick-search-thread-external:inference-1",
      "quick-search-thread-external:inference-2",
    ])
    // Only the active keyboard selection is highlighted while searching (no dual highlight).
    expect(search.querySelectorAll(".is-highlighted")).toHaveLength(1)
    expect(search.querySelector("#quick-search-settings-apps")).toHaveAttribute(
      "data-selected",
      "true"
    )
    expect(
      search.querySelector("#quick-search-thread-external\\:inference-1")
    ).toHaveAttribute("aria-current", "true")

    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(mockRequestSettings).toHaveBeenCalledExactlyOnceWith("apps")
    expect(mockSetActiveThreadId).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "keeps keyboard selection when a result appears under a stationary pointer (move: %s)",
    async (movePointer) => {
      mockExtraSettingsItems.push({
        id: "apps",
        label: "Connectors",
        icon: null,
        aliases: ["apps"],
      })
      mockThreadSearchState.settledQuery = ""
      mockThreadSearchState.isPending = true
      render(() => <QuickSearch isOpen onClose={mockOnClose} />)
      await Promise.resolve()
      const input = searchInput()
      fireEvent.input(input, { target: { value: "apps" } })
      flush()
      expect(input).toHaveAttribute(
        "aria-activedescendant",
        "quick-search-settings-apps"
      )

      mockThreadSearchState.sessions = [
        {
          id: "late-apps",
          title: "Owned apps chat",
          type: "ditto",
          updatedAt: "2026-11-23T00:52:00Z",
        },
      ]
      mockThreadSearchState.settledQuery = "apps"
      mockThreadSearchState.isPending = false
      threadSearchSignals.bump()
      flush()
      const row = await screen.findByRole("option", {
        name: /Owned apps chat/,
      })
      // Layout alone can dispatch mouseenter at the unchanged pointer position.
      fireEvent.mouseEnter(row, { clientX: 600, clientY: 370 })
      flush()
      expect(input).toHaveAttribute(
        "aria-activedescendant",
        "quick-search-settings-apps"
      )
      if (movePointer) {
        fireEvent.mouseMove(row, { clientX: 601, clientY: 370 })
        flush()
        expect(input).toHaveAttribute(
          "aria-activedescendant",
          "quick-search-thread-late-apps"
        )
      }
      fireEvent.keyDown(input, { key: "Enter" })
      flush()
      if (movePointer) {
        expect(mockSetActiveThreadId).toHaveBeenCalledWith("late-apps")
        expect(mockRequestSettings).not.toHaveBeenCalled()
      } else {
        expect(mockRequestSettings).toHaveBeenCalledExactlyOnceWith("apps")
        expect(mockSetActiveThreadId).not.toHaveBeenCalled()
      }
    }
  )

  it.each(["Account", "Profile"])(
    "finds the Account page first for %s",
    async (term) => {
      const registry = await vi.importActual<
        typeof import("@/components/modals/Settings/settingsNav")
      >("@/components/modals/Settings/settingsNav")
      for (const {
        id,
        label,
        pageTitle,
        aliases,
      } of registry.settingsNavItems()) {
        if (id === "general" || id === "danger")
          mockExtraSettingsItems.push({
            id,
            label,
            pageTitle,
            aliases,
            icon: null,
          })
      }
      render(() => (
        <QuickSearch isOpen onClose={mockOnClose} sections={["settings"]} />
      ))
      await Promise.resolve()
      const input = searchInput()
      fireEvent.input(input, { target: { value: term } })
      flush()
      expect(input).toHaveAttribute(
        "aria-activedescendant",
        "quick-search-settings-general"
      )
      fireEvent.keyDown(input, { key: "Enter" })
      flush()
      expect(mockRequestSettings).toHaveBeenCalledExactlyOnceWith("general")
    }
  )

  // These pages open Account for someone who can't use them (DITTO-4399).
  it.each([
    ["local-computer", "On this computer", "local_computers"],
    ["referrals", "Referrals", "referrals"],
    ["email-sequences", "Email sequences", "email_sequences"],
  ] as const)(
    "finds the %s settings page only for people who can open it",
    async (id, label, flag) => {
      mockExtraSettingsItems.push({ id, label, icon: null })
      const search = async () => {
        const view = render(() => (
          <QuickSearch isOpen onClose={mockOnClose} sections={["settings"]} />
        ))
        await Promise.resolve()
        fireEvent.input(searchInput(), { target: { value: label } })
        flush()
        const found = document.getElementById(`quick-search-settings-${id}`)
        view.unmount()
        return found
      }
      expect(await search()).toBeNull()
      enabledFlags.add(flag)
      expect(await search()).not.toBeNull()
    }
  )

  it("ranks direct Settings label matches ahead of alias matches", async () => {
    mockExtraSettingsItems.push(
      {
        id: "apps",
        label: "Connectors",
        icon: null,
        aliases: ["Apps & services", "connectors"],
      },
      {
        id: "consoles",
        label: "Admin consoles",
        pageTitle: "Admin & developer consoles",
        icon: null,
        aliases: ["console", "apps"],
      }
    )

    render(() => (
      <QuickSearch isOpen onClose={mockOnClose} sections={["settings"]} />
    ))
    await Promise.resolve()

    const search = screen.getByRole("search", { name: "Search Ditto" })
    fireEvent.input(searchInput(), { target: { value: "con" } })
    flush()

    const ids = Array.from(
      search.querySelectorAll<HTMLElement>("[data-quick-search-result='true']")
    ).map((el) => el.id)
    // "Connectors" (label prefix) beats "Admin & developer consoles" (word prefix)
    // which beats "Friends" (alias "contacts" prefix), even though Friends is earlier in settingsNavItems.
    expect(ids).toEqual([
      "quick-search-settings-apps",
      "quick-search-settings-consoles",
      "quick-search-settings-friends",
    ])
  })

  it("keeps the active selection pinned by key when async Agents arrive above Workflows", async () => {
    workflowMocks.recipes = [
      {
        id: "recipe-1",
        name: "Invoice triage",
        status: "active",
        updatedAt: "2026-09-01T00:00:00Z",
      },
    ]
    mockThreadSearchState.settledQuery = ""
    mockThreadSearchState.isPending = true

    try {
      render(() => <QuickSearch isOpen onClose={mockOnClose} />)
      await Promise.resolve()

      const search = screen.getByRole("search", { name: "Search Ditto" })
      const input = searchInput()
      fireEvent.input(input, { target: { value: "invoice" } })
      flush()

      expect(
        search.querySelector("#quick-search-workflow-r-recipe-1")
      ).toHaveAttribute("data-selected", "true")

      // Late server thread results insert above Workflows.
      mockThreadSearchState.sessions = [
        {
          id: "thread-invoice-old",
          title: "Old invoice chat",
          type: "chat",
          updatedAt: "2026-05-01T12:00:00.000Z",
        },
      ]
      mockThreadSearchState.settledQuery = "invoice"
      mockThreadSearchState.isPending = false
      threadSearchSignals.bump()
      flush()

      // Selection stays on Invoice triage rather than jumping to index 0.
      expect(
        search.querySelector("#quick-search-workflow-r-recipe-1")
      ).toHaveAttribute("data-selected", "true")
      expect(
        search.querySelector("#quick-search-thread-thread-invoice-old")
      ).not.toHaveAttribute("data-selected")

      fireEvent.keyDown(input, { key: "Enter" })
      flush()
      expect(workflowMocks.openWorkflowTarget).toHaveBeenCalledWith({
        recipeId: "recipe-1",
      })
      expect(mockSetActiveThreadId).not.toHaveBeenCalled()
    } finally {
      workflowMocks.recipes = []
    }
  })

  it("clears stale server agent results on query change and waits before showing empty state", async () => {
    mockThreadSearchState.sessions = [
      {
        id: "thread-app-stale",
        title: "Old app thread",
        type: "chat",
        updatedAt: "2026-05-01T12:00:00.000Z",
      },
    ]
    mockThreadSearchState.settledQuery = "app"
    mockThreadSearchState.isPending = false

    render(() => (
      <QuickSearch isOpen onClose={mockOnClose} sections={["agents"]} />
    ))
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "app" } })
    flush()
    expect(screen.getByText("Old app thread")).toBeInTheDocument()

    // User types "s" -> settledQuery is still "app" during the 250ms debounce.
    fireEvent.input(input, { target: { value: "apps" } })
    flush()
    expect(screen.queryByText("Old app thread")).toBeNull()
    expect(screen.queryByTestId("quick-search-empty")).toBeNull()

    // Debounce fires, server returns empty for "apps".
    mockThreadSearchState.sessions = []
    mockThreadSearchState.settledQuery = "apps"
    mockThreadSearchState.isPending = false
    threadSearchSignals.bump()
    flush()
    expect(screen.getByTestId("quick-search-empty")).toBeVisible()
  })

  it("does not keep thread loading stuck when server thread search is disabled", async () => {
    mockThreadSearchState.settledQuery = ""
    mockThreadSearchState.isEnabled = false
    mockThreadSearchState.isPending = true

    render(() => (
      <QuickSearch isOpen onClose={mockOnClose} sections={["agents"]} />
    ))
    await Promise.resolve()

    fireEvent.input(searchInput(), { target: { value: "unresolved-scope" } })
    flush()

    expect(screen.getByTestId("quick-search-empty")).toBeVisible()
  })
})

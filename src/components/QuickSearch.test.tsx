/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockOnClose = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockRegisterThreadMetadata = vi.fn()
const mockFocusMainInput = vi.fn()
const mockTrack = vi.fn()
const mockSetPendingMemory = vi.fn()
const mockRequestThreadView = vi.hoisted(() => vi.fn())
const mockRequestSettings = vi.hoisted(() => vi.fn())
const mockSetSettingsSurfaceTab = vi.hoisted(() => vi.fn())

const mockUnifiedSearchState = {
  subjects: [],
  memories: [],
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
  hasNextPage: false,
  isFetching: false,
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
    Bot: Icon,
    Hash: Icon,
    Loader2: Icon,
    MessageSquare: Icon,
    Network: Icon,
    Pin: Icon,
    Search: Icon,
    Sparkles: Icon,
    X: Icon,
  }
})

vi.mock("@tanstack/solid-hotkeys", () => ({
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
  }),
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

vi.mock("@/components/modals/Settings/settingsNav", () => ({
  settingsNavItems: () => [
    { id: "preferences", label: "Preferences", icon: null },
    { id: "models", label: "Models", icon: null },
  ],
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    setActiveThreadId: mockSetActiveThreadId,
    sessions: () => mockSessions,
    registerThreadMetadata: mockRegisterThreadMetadata,
  }),
  useThreadSearch: (query: () => string) => {
    mockThreadSearchState.queryAccessor = query
    return {
      sessions: () => {
        const term = query().trim().toLowerCase()
        if (term === "ditto") return mockSessions
        return mockThreadSearchState.sessions
      },
      agents: () => mockThreadSearchState.agents,
      isPending: () => false,
      isFetching: () => mockThreadSearchState.isFetching,
      hasNextPage: () => mockThreadSearchState.hasNextPage,
      fetchNextPage: mockThreadSearchState.fetchNextPage,
    }
  },
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ data: undefined, isLoading: false }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mockTrack>) => mockTrack(...args),
}))

import QuickSearch from "@/components/QuickSearch"

const searchInput = () =>
  screen.getByLabelText("Search agents, settings, and features")

describe("QuickSearch keyboard navigation", () => {
  beforeEach(() => {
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
    mockThreadSearchState.hasNextPage = false
    mockThreadSearchState.isFetching = false
    mockThreadSearchState.queryAccessor = undefined
    mockThreadSearchState.fetchNextPage.mockReset()
    mockUnifiedSearchState.search.mockClear()
    mockUnifiedSearchState.clear.mockClear()

    HTMLElement.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("opens the top agent result when Enter is pressed", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "ditto" } })
    fireEvent.keyDown(input, { key: "Enter" })

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-1")
    expect(mockRegisterThreadMetadata).toHaveBeenCalledWith(mockSessions[0], [])
    expect(mockRequestThreadView).toHaveBeenCalledOnce()
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(mockFocusMainInput).toHaveBeenCalledOnce()
  })

  it("moves through agent results with ArrowDown before Enter", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "ditto" } })
    fireEvent.keyDown(input, { key: "ArrowDown" })
    fireEvent.keyDown(input, { key: "Enter" })

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-2")
    expect(mockRequestThreadView).toHaveBeenCalledOnce()
    expect(mockFocusMainInput).toHaveBeenCalledOnce()
  })

  it("moves backward through results with ArrowUp", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "ditto" } })
    fireEvent.keyDown(input, { key: "ArrowUp" })
    fireEvent.keyDown(input, { key: "Enter" })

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
      expect(screen.queryByText("Hidden Search Card")).toBeNull()
    } finally {
      mockSessions.pop()
    }
  })

  it("navigates to a settings tab when a settings result is selected", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "preferences" } })
    fireEvent.keyDown(input, { key: "Enter" })

    expect(mockSetSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
    expect(mockRequestSettings).toHaveBeenCalledOnce()
    expect(mockOnClose).toHaveBeenCalledOnce()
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

    expect(screen.getByText("Family Chat")).toBeInTheDocument()
  })

  it("does not run memory content search for default agent/contact input", async () => {
    vi.useFakeTimers()
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = searchInput()
    fireEvent.input(input, { target: { value: "aaliyah_legacy_handle" } })
    vi.advanceTimersByTime(350)

    expect(mockUnifiedSearchState.search).not.toHaveBeenCalled()
  })

  it("runs memory content search after the explicit global memory action", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    fireEvent.input(searchInput(), {
      target: { value: "aaliyah_legacy_handle" },
    })

    expect(mockUnifiedSearchState.search).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Search memories" }))

    expect(mockUnifiedSearchState.search).toHaveBeenCalledWith(
      "aaliyah_legacy_handle"
    )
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
    await vi.runOnlyPendingTimersAsync()

    expect(mockUnifiedSearchState.search).toHaveBeenCalledWith(
      "aaliyah_legacy_handle"
    )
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
    fireEvent.keyDown(input, { key: "Enter" })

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
    fireEvent.click(
      screen.getByRole("button", { name: /Aaliyah Ledger Old Telegram/ })
    )

    expect(closeAndClear).toHaveBeenCalledOnce()
    expect(mockRegisterThreadMetadata).toHaveBeenCalledWith(oldSession, [
      oldAgent,
    ])
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("old-contact")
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
    fireEvent.click(screen.getByRole("button", { name: "Load more agents" }))

    expect(mockThreadSearchState.fetchNextPage).toHaveBeenCalledOnce()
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
    expect(search.querySelector(".v2-quick-search-backdrop")).toBeNull()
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
    expect(dismiss).not.toHaveBeenCalled()
    fireEvent.keyDown(searchInput(), { key: "Escape" })
    expect(dismiss).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "Close search" }))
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
    const results = search.querySelector(".v2-quick-search-results")
    const availableHeight = () =>
      search.style.getPropertyValue("--v2-search-available-height")
    fireEvent.input(input, { target: { value: "ditto" } })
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
    expect(search.querySelector(".v2-quick-search-results")).toBe(results)
    expect(screen.getByText("Ditto Features")).toBeInTheDocument()

    viewport.height = 20
    viewport.offsetTop = 0
    viewport.dispatchEvent(new Event("resize"))
    expect(availableHeight()).toBe("0px")

    setOpen(false)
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
    expect(search.style.getPropertyValue("--v2-search-available-height")).toBe(
      "724px"
    )

    vi.stubGlobal("innerHeight", 500)
    window.dispatchEvent(new Event("resize"))
    expect(search.style.getPropertyValue("--v2-search-available-height")).toBe(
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

    fireEvent.input(searchInput(), { target: { value: "ditto" } })
    fireEvent.keyDown(searchInput(), { key: "Enter" })
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(dismiss).not.toHaveBeenCalled()
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-1")
    expect(mockFocusMainInput).toHaveBeenCalledOnce()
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
    fireEvent.click(button)
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(dismiss).not.toHaveBeenCalled()
    expect(pageAction).toHaveBeenCalledOnce()
  })
})

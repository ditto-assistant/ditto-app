/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockOnClose = vi.fn()
const mockSetActiveThreadId = vi.fn()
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
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ data: undefined, isLoading: false }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mockTrack>) => mockTrack(...args),
}))

import QuickSearch from "@/components/QuickSearch"

describe("QuickSearch keyboard navigation", () => {
  beforeEach(() => {
    mockOnClose.mockReset()
    mockSetActiveThreadId.mockReset()
    mockFocusMainInput.mockReset()
    mockTrack.mockReset()
    mockSetPendingMemory.mockReset()
    mockRequestThreadView.mockReset()
    mockRequestSettings.mockReset()
    mockSetSettingsSurfaceTab.mockReset()
    mockUnifiedSearchState.search.mockClear()
    mockUnifiedSearchState.clear.mockClear()

    HTMLElement.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    cleanup()
  })

  it("opens the top agent result when Enter is pressed", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = screen.getByLabelText(
      "Search agents, settings, features, and memories"
    )
    fireEvent.input(input, { target: { value: "ditto" } })
    fireEvent.keyDown(input, { key: "Enter" })

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-1")
    expect(mockRequestThreadView).toHaveBeenCalledOnce()
    expect(mockOnClose).toHaveBeenCalledOnce()
    expect(mockFocusMainInput).toHaveBeenCalledOnce()
  })

  it("moves through agent results with ArrowDown before Enter", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = screen.getByLabelText(
      "Search agents, settings, features, and memories"
    )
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

    const input = screen.getByLabelText(
      "Search agents, settings, features, and memories"
    )
    fireEvent.input(input, { target: { value: "ditto" } })
    fireEvent.keyDown(input, { key: "ArrowUp" })
    fireEvent.keyDown(input, { key: "Enter" })

    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-2")
  })

  it("does not duplicate Search-card sessions in global agent results", async () => {
    mockSessions.push({
      id: "search-session-1",
      title: "Hidden Search Card",
      type: "chat",
      updatedAt: "2026-08-21T12:00:00.000Z",
      metadata: { searchCard: { version: 1, state: "active" } },
    } as (typeof mockSessions)[number])
    try {
      render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
      await Promise.resolve()

      const input = screen.getByLabelText(
        "Search agents, settings, features, and memories"
      )
      fireEvent.input(input, { target: { value: "Hidden Search Card" } })

      expect(screen.queryByText("Hidden Search Card")).toBeNull()
    } finally {
      mockSessions.pop()
    }
  })

  it("navigates to a settings tab when a settings result is selected", async () => {
    render(() => <QuickSearch isOpen={true} onClose={mockOnClose} />)
    await Promise.resolve()

    const input = screen.getByLabelText(
      "Search agents, settings, features, and memories"
    )
    fireEvent.input(input, { target: { value: "preferences" } })
    fireEvent.keyDown(input, { key: "Enter" })

    expect(mockSetSettingsSurfaceTab).toHaveBeenCalledWith("preferences")
    expect(mockRequestSettings).toHaveBeenCalledOnce()
    expect(mockOnClose).toHaveBeenCalledOnce()
  })
})

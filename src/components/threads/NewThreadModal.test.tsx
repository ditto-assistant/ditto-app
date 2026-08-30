/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockCreateThread = vi.fn()
const mockUpdateThread = vi.fn()
const mockSetEditingSession = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockCreateCloseHandler = vi.fn(() => vi.fn())
const mockTrack = vi.fn()
const mockFocusMainInput = vi.fn()

const mockTopSubjects = [
  { id: "top-1", subjectText: "Finance", description: "" },
]

const mockSearchState = {
  subjects: [{ id: "subj-1", subjectText: "React", description: "" }],
  memories: [{ id: "mem-1" }],
  externalMemories: [],
  pairDetails: {
    "mem-1": {
      subjects: [{ subjectText: "Budget" }],
      description: "Monthly budget review",
      timestampFormatted: "Yesterday",
    },
  },
  isSearching: false,
  searchTerm: null as string | null,
  error: null as string | null,
  search: vi.fn(async () => {}),
  clear: vi.fn(),
}

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Brain: Icon,
    FileText: Icon,
    Lightbulb: Icon,
    Search: Icon,
    Tag: Icon,
    X: Icon,
    Lock: Icon,
    Wrench: Icon,
  }
})

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => false,
}))

vi.mock("sonner-solid", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock("@/components/modals/Modal", () => ({
  default: (props: { title: string; children: JSX.Element }) => (
    <div>
      <h1>{props.title}</h1>
      {props.children}
    </div>
  ),
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    onClick?: () => void
    disabled?: boolean
    variant?: string
    size?: string
  }) => (
    <button onClick={props.onClick} disabled={props.disabled}>
      {props.children}
    </button>
  ),
}))

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 1 },
  useModal: () => ({
    createCloseHandler: mockCreateCloseHandler,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    createThread: mockCreateThread,
    updateThread: mockUpdateThread,
    editingSession: () => null,
    setEditingSession: mockSetEditingSession,
    setActiveThreadId: mockSetActiveThreadId,
  }),
}))

vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    isLoading: () => false,
    topSubjects: () => mockTopSubjects,
  }),
}))

vi.mock("@/hooks/useUnifiedMemorySearch", () => ({
  useUnifiedMemorySearch: () => mockSearchState,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-123" }),
  }),
}))

vi.mock("@/hooks/useAgentTools", () => ({
  useAgentTools: () => ({
    isPending: false,
    isLoading: false,
    isSuccess: true,
    isError: false,
    data: {
      workspaceKind: "personal",
      personalConnectionPolicy: "allow_all",
      tools: [
        {
          name: "search_web",
          label: "Search Web",
          description: "Search live sources",
          group: "ditto",
          connectionId: "",
          connectionName: "",
          personalConnection: false,
          available: true,
          blockedReason: "",
        },
        {
          name: "github__get_file_contents",
          label: "Get File Contents",
          description: "Read a GitHub file",
          group: "github",
          connectionId: "github-app",
          connectionName: "GitHub",
          personalConnection: true,
          available: true,
          blockedReason: "",
        },
      ],
    },
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mockTrack>) => mockTrack(...args),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput: mockFocusMainInput,
  }),
}))

import { NewThreadModal } from "@/components/threads/NewThreadModal"

describe("NewThreadModal", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockCreateThread.mockReset()
    mockUpdateThread.mockReset()
    mockSetEditingSession.mockReset()
    mockSetActiveThreadId.mockReset()
    mockCreateCloseHandler.mockClear()
    mockTrack.mockReset()
    mockFocusMainInput.mockReset()
    mockSearchState.search.mockClear()
    mockSearchState.clear.mockClear()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it("keeps the search text after adding a subject from search results", async () => {
    render(() => <NewThreadModal />)

    const input = screen.getByPlaceholderText("Search subjects or memories...")
    fireEvent.input(input, { target: { value: "rea" } })

    expect(screen.getByRole("button", { name: "React" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "React" }))

    expect(input).toHaveValue("rea")
    expect(screen.getByLabelText("Remove subject React")).toBeInTheDocument()
  })

  it("keeps the search text after adding a memory from search results", async () => {
    render(() => <NewThreadModal />)

    const input = screen.getByPlaceholderText("Search subjects or memories...")
    fireEvent.input(input, { target: { value: "bud" } })

    expect(screen.getByRole("button", { name: /Budget/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Budget/i }))

    expect(input).toHaveValue("bud")
    expect(screen.getByLabelText("Remove memory Budget")).toBeInTheDocument()
  })

  it("focuses the main composer after creating an agent", async () => {
    mockCreateThread.mockResolvedValue({ id: "thread-123" })

    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByRole("button", { name: "Create Agent" }))
    await Promise.resolve()

    expect(mockCreateThread).toHaveBeenCalledOnce()
    expect(mockCreateThread).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTools: [] })
    )
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-123")
    expect(mockFocusMainInput).toHaveBeenCalledOnce()
  })

  it("saves a fixed allowlist when tools are customized", async () => {
    mockCreateThread.mockResolvedValue({ id: "thread-123" })
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByRole("radio", { name: /Choose tools/i }))
    fireEvent.click(screen.getByLabelText(/Get File Contents/i))
    fireEvent.click(screen.getByRole("button", { name: "Create Agent" }))
    await Promise.resolve()

    expect(mockCreateThread).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTools: ["search_web"] })
    )
  })
})

import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import type { Session } from "@/api/sessions"
import { saveDraft } from "@/lib/composerDrafts"
import {
  failedAgentCreationFor,
  forgetFailedAgentCreation,
} from "@/lib/failedAgentCreation"
import { CreationUnconfirmedError } from "@/lib/settleCreation"
import { toast } from "@/lib/toast"

const mockCreateThread = vi.fn()
const mockUpdateThread = vi.fn()
const mockReadMetadata = vi.fn()
const mockDropDeletedChat = vi.fn()
const mockSetEditingSession = vi.fn()
const mockSetActiveThreadId = vi.fn()
const mockRegisterThreadMetadata = vi.fn()
const mockUnregisterThreadMetadata = vi.fn()
const mockCreateCloseHandler = vi.fn(() => () => {
  mockModalOpen = false
})
const mockOpenModal = vi.fn()
let mockModalOpen = true
const mockTrack = vi.fn()
const mockFocusMainInput = vi.fn()
const mockFetch = vi.fn()
const mockToolsEnabled = vi.fn()
const mockRequestConfirmation = vi.fn()
let mockSidebarAgents: {
  id: string
  kind: string
  name: string
  metadata: object
  kgId: string
}[] = []
let mockEditingSession: Session | null = null
let mockActiveThreadId: string | null = "main"
let mockKgID: string | undefined = ""
const [mockKgVersion, setMockKgVersion] = createSignal(0)
let mockOpeningContext: "agent" | undefined

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) => mockFetch(...args),
}))

const mockTopSubjects = [
  { id: "top-1", subjectText: "Finance", description: "" },
]

const [topError, setTopError] = createSignal<string | null>(null)
const [topRows, setTopRows] = createSignal(mockTopSubjects)
const refetchSubjects = vi.fn()

const [mockQuery, setMockQuery] = createSignal<string | null>(null)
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
  error: null as string | null,
  search: vi.fn(async (term: string) => {
    setMockQuery(term)
  }),
  clear: vi.fn(() => setMockQuery(null)),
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
    Check: Icon,
    ChevronDown: Icon,
    Lock: Icon,
    Wrench: Icon,
  }
})

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => false,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock("@/components/modals/Modal", () => ({
  default: (props: {
    title: string
    children: JSX.Element
    onRequestClose?: () => void
  }) => (
    <div>
      <h1>{props.title}</h1>
      <button type="button" onClick={() => props.onRequestClose?.()}>
        Dismiss modal
      </button>
      {props.children}
    </div>
  ),
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    ref?: (button: HTMLButtonElement) => void
    children: JSX.Element
    onClick?: () => void
    onKeyDown?: (event: KeyboardEvent) => void
    disabled?: boolean
    variant?: string
    size?: string
    type?: "button" | "submit" | "reset"
    "aria-label"?: string
  }) => (
    <button
      ref={props.ref}
      aria-label={props["aria-label"]}
      type={props.type ?? "button"}
      onClick={props.onClick}
      onKeyDown={props.onKeyDown}
      disabled={props.disabled}
    >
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
    createOpenHandler:
      (...args: unknown[]) =>
      () =>
        mockOpenModal(...args),
    getModalState: () =>
      mockModalOpen ? { openingContext: mockOpeningContext } : undefined,
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    requestConfirmation: (...args: unknown[]) =>
      mockRequestConfirmation(...args),
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    createThread: mockCreateThread,
    updateThread: mockUpdateThread,
    readThreadMetadata: mockReadMetadata,
    dropDeletedChat: mockDropDeletedChat,
    sidebarAgents: () => mockSidebarAgents,
    editingSession: () => mockEditingSession,
    setEditingSession: mockSetEditingSession,
    editingLoad: () => null,
    activeThreadId: () => mockActiveThreadId,
    setActiveThreadId: (id: string | null) => {
      mockActiveThreadId = id
      mockSetActiveThreadId(id)
    },
    registerThreadMetadata: mockRegisterThreadMetadata,
    unregisterThreadMetadata: (sessionId: string, agentId?: string) => {
      mockUnregisterThreadMetadata(sessionId, agentId)
      if (mockActiveThreadId === sessionId) {
        mockActiveThreadId = null
      }
    },
    sessions: () => [],
  }),
}))

vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    isLoading: () => false,
    topSubjects: topRows,
    error: topError,
    refetch: refetchSubjects,
  }),
}))

const mockPairDetails = vi.hoisted(() => vi.fn())
vi.mock("@/api/kg", async (importActual) => ({
  ...(await importActual<typeof import("@/api/kg")>()),
  getComprehensivePairDetails: mockPairDetails,
}))

vi.mock("@/hooks/useUnifiedMemorySearch", () => ({
  useUnifiedMemorySearch: () => ({
    ...mockSearchState,
    get searchTerm() {
      return mockQuery()
    },
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-123" }),
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => {
    mockKgVersion()
    return mockKgID
  },
}))

vi.mock("@/components/agents/AgentProjectsDialog", () => ({
  AgentProjectsDialog: (props: { agentId: string; agentName: string }) => (
    <div data-testid="agent-projects-dialog">
      {props.agentId}|{props.agentName}
    </div>
  ),
}))

vi.mock("@/components/agents/AgentSkillsDialog", () => ({
  AgentSkillsDialog: (props: { agentId: string; agentName?: string }) => (
    <div data-testid="agent-skills-dialog">
      {props.agentId}|{props.agentName}
    </div>
  ),
}))

const mockSaveModel = vi.fn(async () => {})
vi.mock("@/components/threads/AgentModelField", () => ({
  AgentModelField: (props: {
    threadId: string
    kgId: string
    onPendingChange?: (save: (() => Promise<void>) | null) => void
  }) => (
    <>
      <div data-testid="agent-model-field">
        {props.threadId}|{props.kgId}
      </div>
      <button
        type="button"
        onClick={() => props.onPendingChange?.(mockSaveModel)}
      >
        Pick a model
      </button>
    </>
  ),
}))

vi.mock("@/components/agents/AgentPublishSection", () => ({
  AgentPublishSection: (props: { agentId: string }) => (
    <div data-testid="agent-publish-section">{props.agentId}</div>
  ),
}))

vi.mock("@/components/agents/AgentEmailSection", () => ({
  AgentEmailSection: (props: { agentId: string }) => (
    <div data-testid="agent-email-section">{props.agentId}</div>
  ),
}))

vi.mock("@/components/agents/AgentSharingSection", () => ({
  AgentSharingSection: (props: { agentId: string }) => (
    <div data-testid="agent-sharing-section">{props.agentId}</div>
  ),
}))

vi.mock("@/hooks/useAgentTools", () => ({
  useRequestCompanyMCPConnectionAccess: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
  useAgentTools: (enabled: () => boolean) => {
    mockToolsEnabled(enabled())
    return {
      isPending: false,
      isLoading: false,
      isSuccess: true,
      isError: false,
      data: {
        workspaceKind: "personal",
        personalConnectionPolicy: "allow_all",
        connections: [],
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
            name: "read_links",
            label: "Read Links",
            description: "Read linked pages",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "browser_navigate",
            label: "Browser Navigate",
            description: "Navigate the browser",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "create_image",
            label: "Create Image",
            description: "Generate an image",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "fetch_memories",
            label: "Fetch Memories",
            description: "Fetch full memory text",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "create_workflow",
            label: "Create Workflow",
            description: "Create a workflow",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "artifacts",
            label: "Artifacts",
            description: "Create and edit artifacts",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "generate_docx",
            label: "Generate Docx",
            description: "Create a Word document",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "gen_ui",
            label: "Gen UI",
            description: "Show interactive app controls",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "discover_capabilities",
            label: "Discover Capabilities",
            description: "Explain Ditto features",
            group: "ditto",
            connectionId: "",
            connectionName: "",
            personalConnection: false,
            available: true,
            blockedReason: "",
          },
          {
            name: "file_feedback_for_team",
            label: "File Feedback For Team",
            description: "Draft product feedback",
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
          {
            name: "composio__notion__notion_search_pages",
            label: "Search Pages",
            description: "Search pages in Notion",
            group: "composio",
            connectionId: "notion",
            connectionName: "Notion",
            personalConnection: true,
            access: "read_only",
            available: true,
            blockedReason: "",
          },
          {
            name: "composio__notion__notion_create_page",
            label: "Create Page",
            description: "Create a page in Notion",
            group: "composio",
            connectionId: "notion",
            connectionName: "Notion",
            personalConnection: true,
            access: "write",
            available: true,
            blockedReason: "",
          },
          {
            name: "composio__notion__notion_delete_page",
            label: "Delete Page",
            description: "Delete a page in Notion",
            group: "composio",
            connectionId: "notion",
            connectionName: "Notion",
            personalConnection: true,
            access: "destructive",
            available: true,
            blockedReason: "",
          },
          {
            name: "composio__jira__jira_search_issues",
            label: "Search Issues",
            description: "Search Jira issues",
            group: "composio",
            connectionId: "jira",
            connectionName: "Jira",
            personalConnection: true,
            access: "read_only",
            available: true,
            blockedReason: "",
          },
          {
            name: "composio__jira__jira_delete_issue",
            label: "Delete Issue",
            description: "Delete an issue in Jira",
            group: "composio",
            connectionId: "jira",
            connectionName: "Jira",
            personalConnection: true,
            access: "destructive",
            available: true,
            blockedReason: "",
          },
        ],
      },
    }
  },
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
import type { JSX } from "@solidjs/web"

describe("NewThreadModal", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockCreateThread.mockReset()
    mockUpdateThread.mockReset()
    mockReadMetadata
      .mockReset()
      .mockImplementation(async () => mockEditingSession?.metadata ?? {})
    mockSetEditingSession.mockReset()
    mockSetActiveThreadId.mockReset()
    mockCreateCloseHandler.mockReset()
    mockOpenModal.mockReset()
    mockModalOpen = true
    for (const kgID of ["", "team-kg"])
      forgetFailedAgentCreation(
        failedAgentCreationFor({ uid: "user-123", kgID, accountVersion: 0 })
      )
    mockTrack.mockReset()
    mockFocusMainInput.mockReset()
    mockSidebarAgents = []
    mockEditingSession = null
    mockActiveThreadId = "main"
    mockKgID = ""
    mockOpeningContext = undefined
    setTopRows(mockTopSubjects)
    setTopError(null)
    refetchSubjects.mockReset()
    mockFetch.mockReset()
    mockPairDetails.mockReset().mockResolvedValue({ err: "unavailable" })
    mockToolsEnabled.mockReset()
    mockRequestConfirmation.mockReset().mockResolvedValue(true)
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    mockSearchState.search.mockClear()
    mockSearchState.clear.mockClear()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    flush()
    vi.useRealTimers()
  })

  it.each([
    ["agent", "New agent", "Agent name", "Create agent"],
    [undefined, "New Ditto", "Ditto name", "Create Ditto"],
  ] as const)(
    "keeps the %s entry point terminology throughout creation",
    (context, heading, field, action) => {
      mockOpeningContext = context
      render(() => <NewThreadModal />)
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument()
      expect(screen.getByRole("textbox", { name: field })).toBeInTheDocument()
      expect(screen.getByRole("button", { name: action })).toBeInTheDocument()
      expect(
        screen.queryByText(context === "agent" ? "Ditto name" : "Agent name")
      ).not.toBeInTheDocument()
    }
  )

  it.each(["normal", "subagent", undefined] as const)(
    "renames an owned %s chat without agent configuration writes",
    async (threadKind) => {
      mockEditingSession = {
        id: "child-chat",
        agentId: "coding-agent",
        threadKind,
        title: "claude-code 0badf00d",
        type: "external",
        status: "active",
        pinned: false,
        metadata: { allowed_tools: ["search_web"], thought_train_id: 42 },
        createdAt: "2026-09-16T12:00:00Z",
        updatedAt: "2026-09-16T12:00:00Z",
      }
      mockUpdateThread.mockResolvedValue(undefined)
      render(() => <NewThreadModal />)
      expect(mockToolsEnabled).toHaveBeenCalledWith(false)
      expect(
        screen.getByRole("heading", { name: "Edit chat" })
      ).toBeInTheDocument()
      const input = screen.getByRole("textbox", { name: "Chat name" })
      expect(input).toHaveValue("claude-code 0badf00d")
      expect(screen.queryByText("Ditto name")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("radio", { name: /Limited access/i })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByPlaceholderText("Search subjects or memories...")
      ).not.toBeInTheDocument()
      expect(screen.queryByText("Notes")).not.toBeInTheDocument()
      expect(screen.queryByTestId("agent-model-field")).not.toBeInTheDocument()
      fireEvent.input(input, { target: { value: "Investigate latency" } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
      flush()
      await Promise.resolve()
      expect(mockUpdateThread).toHaveBeenCalledExactlyOnceWith("child-chat", {
        title: "Investigate latency",
      })
      expect(mockFetch).not.toHaveBeenCalled()
      expect(mockCreateThread).not.toHaveBeenCalled()
    }
  )

  it("saves the renamed chat when pressing Enter in Edit chat (DITTO-2805)", async () => {
    const closeHandler = vi.fn()
    mockCreateCloseHandler.mockReturnValueOnce(closeHandler)
    mockEditingSession = {
      id: "child-chat",
      agentId: "main",
      threadKind: "normal",
      title: "Original chat title",
      type: "chat",
      status: "active",
      pinned: false,
      createdAt: "2026-09-16T12:00:00Z",
      updatedAt: "2026-09-16T12:00:00Z",
    }
    mockUpdateThread.mockResolvedValue(undefined)
    render(() => <NewThreadModal />)

    const input = screen.getByRole("textbox", { name: "Chat name" })
    // Pressing Enter with no changes does not submit.
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await Promise.resolve()
    expect(mockUpdateThread).not.toHaveBeenCalled()

    // Pressing Enter while IME composing does not submit.
    fireEvent.input(input, { target: { value: "QA rename 1520" } })
    flush()
    fireEvent.keyDown(input, { key: "Enter", isComposing: true })
    flush()
    await Promise.resolve()
    expect(mockUpdateThread).not.toHaveBeenCalled()

    // Pressing Enter submits the renamed title and closes the dialog.
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await Promise.resolve()
    expect(mockUpdateThread).toHaveBeenCalledExactlyOnceWith("child-chat", {
      title: "QA rename 1520",
    })
    expect(closeHandler).toHaveBeenCalledTimes(1)
  })

  it("saves the renamed agent when pressing Enter in Edit agent, but not from memory search (DITTO-2805)", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = {
      id: "agent-main",
      agentId: "agent-main",
      threadKind: "main",
      title: "Ditto",
      type: "chat",
      status: "active",
      pinned: false,
      createdAt: "2026-09-16T12:00:00Z",
      updatedAt: "2026-09-16T12:00:00Z",
    }
    mockUpdateThread.mockResolvedValue(undefined)
    render(() => <NewThreadModal />)

    const nameInput = screen.getByRole("textbox", { name: "Agent name" })
    fireEvent.input(nameInput, { target: { value: "Ditto Renamed" } })
    flush()

    // Pressing Enter inside memory search must not save and close the editor.
    const searchInput = screen.getByPlaceholderText(
      "Search subjects or memories..."
    )
    fireEvent.keyDown(searchInput, { key: "Enter" })
    flush()
    await Promise.resolve()
    expect(mockUpdateThread).not.toHaveBeenCalled()

    // Pressing Enter in the Agent name field submits cleanly.
    fireEvent.keyDown(nameInput, { key: "Enter" })
    flush()
    await Promise.resolve()
    expect(mockUpdateThread).toHaveBeenCalledWith("agent-main", {
      title: "Ditto Renamed",
    })
  })

  it("ignores modal dismissal while a save is in flight so failed saves stay retryable", async () => {
    const closeHandler = vi.fn()
    mockCreateCloseHandler.mockReturnValue(closeHandler)
    mockEditingSession = {
      id: "child-chat",
      agentId: "main",
      threadKind: "normal",
      title: "Original chat title",
      type: "chat",
      status: "active",
      pinned: false,
      createdAt: "2026-09-16T12:00:00Z",
      updatedAt: "2026-09-16T12:00:00Z",
    }
    let rejectSave!: (error: Error) => void
    mockUpdateThread.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject
        })
    )
    render(() => <NewThreadModal />)

    const input = screen.getByRole("textbox", { name: "Chat name" })
    fireEvent.input(input, { target: { value: "Pending rename" } })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    // While saving, backdrop/header/Escape dismissal must not close or prompt.
    fireEvent.click(screen.getByRole("button", { name: "Dismiss modal" }))
    flush()
    expect(mockRequestConfirmation).not.toHaveBeenCalled()
    expect(closeHandler).not.toHaveBeenCalled()
    expect(mockSetEditingSession).not.toHaveBeenCalled()

    rejectSave(new Error("network error"))
    await Promise.resolve()
    await Promise.resolve()
    flush()

    // Once settled, dismissal asks to discard the unsaved rename and closes on confirm.
    fireEvent.click(screen.getByRole("button", { name: "Dismiss modal" }))
    flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(mockRequestConfirmation).toHaveBeenCalledTimes(1)
    expect(closeHandler).toHaveBeenCalledTimes(1)
    expect(mockSetEditingSession).toHaveBeenCalledWith(null)
  })

  it.each(["main", undefined] as const)(
    "keeps agent settings for a %s main thread",
    async (threadKind) => {
      mockEditingSession = {
        id: "agent-main",
        agentId: "agent-main",
        threadKind,
        title: "Coding agent",
        type: "chat",
        status: "active",
        pinned: false,
        metadata: { allowed_tools: ["search_web"] },
        createdAt: "2026-09-16T12:00:00Z",
        updatedAt: "2026-09-16T12:00:00Z",
      }
      mockUpdateThread.mockResolvedValue(undefined)
      render(() => <NewThreadModal />)
      expect(mockToolsEnabled).toHaveBeenCalledWith(true)
      expect(
        screen.getByRole("heading", { name: "Edit Ditto" })
      ).toBeInTheDocument()
      expect(screen.getByRole("textbox", { name: "Ditto name" })).toHaveValue(
        "Coding agent"
      )
      expect(
        screen.getByRole("radio", { name: /Limited access/i })
      ).toBeInTheDocument()
      expect(
        screen.getByPlaceholderText("Search subjects or memories...")
      ).toBeInTheDocument()
      fireEvent.input(screen.getByRole("textbox", { name: "Ditto name" }), {
        target: { value: "Coding agent v2" },
      })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
      flush()
      await Promise.resolve()
      expect(mockUpdateThread).toHaveBeenCalledWith("agent-main", {
        title: "Coding agent v2",
      })
    }
  )

  it("retires stale context results during debounce and restores suggestions for whitespace", () => {
    render(() => <NewThreadModal />)
    const input = screen.getByLabelText("Search subjects or memories")
    const type = (value: string) => {
      fireEvent.input(input, { target: { value } })
      flush()
    }
    type("rea")
    vi.advanceTimersByTime(300)
    flush()
    expect(screen.getByRole("button", { name: "React" })).toBeInTheDocument()
    type("  budget  ")
    expect(screen.queryByRole("button", { name: "React" })).toBeNull()
    expect(screen.getByText("Searching...")).toBeInTheDocument()
    vi.advanceTimersByTime(300)
    flush()
    expect(mockSearchState.search).toHaveBeenLastCalledWith("budget")
    type("  ")
    vi.advanceTimersByTime(300)
    flush()
    expect(mockSearchState.search).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("button", { name: /Budget/i })).toBeNull()
    expect(screen.getByRole("button", { name: "Finance" })).toBeInTheDocument()
  })

  it("announces settled empty context results and clears them on input", () => {
    const initial = { ...mockSearchState }
    try {
      Object.assign(mockSearchState, { subjects: [], memories: [] })
      render(() => <NewThreadModal />)
      const input = screen.getByLabelText("Search subjects or memories")
      const statuses = screen.queryAllByRole("status")
      const query = "M".repeat(180)
      fireEvent.input(input, { target: { value: `  ${query}  ` } })
      flush()
      expect(screen.queryByText(/No results for/)).toBeNull()
      vi.advanceTimersByTime(300)
      flush()
      const message = screen.getByText(`No results for "${query}"`)
      expect(message).toHaveClass("wrap-anywhere")
      const status = message.closest('[role="status"]')
      expect(statuses).toContain(status)
      fireEvent.input(input, { target: { value: "other" } })
      flush()
      expect(status).toBeEmptyDOMElement()
    } finally {
      Object.assign(mockSearchState, initial)
    }
  })

  it("distinguishes memories without pair details using the displayed message", () => {
    const initial = { ...mockSearchState }
    try {
      const messages = ["Pricing starts at $20", "Pricing review on Friday"]
      Object.assign(mockSearchState, {
        subjects: [],
        memories: [
          ...messages.map((message, i) => ({
            id: "pricing-" + i,
            source: "chat:telegram:group",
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
                content:
                  'author="Maya Chen" | provider_user_id="12345" | direction=peer | message=' +
                  JSON.stringify(message),
              },
            ],
          })),
          { id: "empty" },
        ],
      })
      render(() => <NewThreadModal />)
      const input = screen.getByLabelText("Search subjects or memories")
      fireEvent.input(input, { target: { value: "Pricing" } })
      flush()
      vi.advanceTimersByTime(300)
      flush()
      expect(screen.queryByText(/provider_user_id|12345/)).toBeNull()
      expect(
        screen.queryAllByRole("button", { name: "Memory from unknown date" })
      ).toHaveLength(1)
      for (const message of messages) {
        fireEvent.click(screen.getByRole("button", { name: message }))
        flush()
      }
      fireEvent.input(input, { target: { value: "" } })
      flush()
      for (const message of messages)
        expect(
          screen.getByLabelText("Remove memory " + message)
        ).toBeInTheDocument()
    } finally {
      Object.assign(mockSearchState, initial)
    }
  })

  it("names attached memories so that ones with the same subjects differ (DITTO-5390)", () => {
    const initial = { ...mockSearchState }
    const detail = (title: string) => ({
      title,
      subjects: [{ subjectText: "Ditto Web App" }, { subjectText: "GitHub" }],
      description: "",
      timestampFormatted: "Yesterday",
    })
    try {
      Object.assign(mockSearchState, {
        subjects: [],
        memories: [
          { id: "a" },
          { id: "b" },
          { id: "c", input: [{ type: "text", content: "What is trending?" }] },
        ],
        pairDetails: {
          a: detail("Trending repositories report"),
          b: detail("Trending page layout"),
          // What the API client fills in when there is no title.
          c: detail("Memory"),
        },
      })
      render(() => <NewThreadModal />)
      const input = screen.getByLabelText("Search subjects or memories")
      fireEvent.input(input, { target: { value: "github" } })
      flush()
      vi.advanceTimersByTime(300)
      flush()
      for (const row of screen.getAllByRole("button", {
        name: /Ditto Web App/,
      })) {
        fireEvent.click(row)
        flush()
      }
      fireEvent.input(input, { target: { value: "" } })
      flush()
      for (const name of [
        "Trending repositories report",
        "Trending page layout",
        "What is trending?",
      ]) {
        expect(screen.getByLabelText(`Remove memory ${name}`)).toBeVisible()
        expect(screen.getByTitle(`${name} · Yesterday`)).toHaveTextContent(
          // No date beside names that already differ.
          new RegExp(`^${name.replace("?", "\\?")}$`)
        )
      }
    } finally {
      Object.assign(mockSearchState, initial)
    }
  })

  it("shows the date of attached memories that share a name (DITTO-5390)", () => {
    const initial = { ...mockSearchState }
    const name = "Browser Soak Check Results"
    const soak = (timestampFormatted: string) => ({
      title: name,
      subjects: [{ subjectText: "GitHub" }],
      description: "",
      timestampFormatted,
    })
    const untitled = new Date("2027-01-02T09:30:00Z")
    try {
      Object.assign(mockSearchState, {
        subjects: [],
        memories: [
          { id: "a" },
          { id: "b" },
          // The search sends no details for some memories.
          {
            id: "c",
            timestamp: untitled,
            input: [{ type: "text", content: "GitHub trending today" }],
          },
        ],
        pairDetails: { a: soak("Monday"), b: soak("Tuesday") },
      })
      render(() => <NewThreadModal />)
      const input = screen.getByLabelText("Search subjects or memories")
      fireEvent.input(input, { target: { value: "github" } })
      flush()
      vi.advanceTimersByTime(300)
      flush()
      for (const row of screen.getAllByRole("button", { name: /GitHub/ })) {
        fireEvent.click(row)
        flush()
      }
      fireEvent.input(input, { target: { value: "" } })
      flush()
      expect(screen.getByText("Monday")).toBeVisible()
      expect(screen.getByText("Tuesday")).toBeVisible()
      expect(
        screen.getByTitle(
          `GitHub trending today · ${untitled.toLocaleString()}`
        )
      ).toHaveTextContent(/^GitHub trending today$/)
      fireEvent.click(screen.getByLabelText(`Remove memory ${name} · Monday`))
      flush()
      // The one left needs no date any more.
      expect(screen.getByLabelText(`Remove memory ${name}`)).toBeVisible()
      expect(screen.queryByText("Tuesday")).toBeNull()
    } finally {
      Object.assign(mockSearchState, initial)
    }
  })

  it("names saved memories once they are read, and keeps their label if they can't be (DITTO-5390)", async () => {
    mockEditingSession = editableAgent({ thought_train_id: 42 })
    const label = "Ditto Web App · GitHub"
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          thought_trains: [
            {
              id: 42,
              items: ["a", "gone"].map((reference_id, i) => ({
                id: i + 1,
                item_type: "memory",
                reference_id,
                label,
              })),
            },
          ],
        })
      )
    )
    let answer!: (value: unknown) => void
    mockPairDetails.mockReturnValue(new Promise((done) => (answer = done)))
    render(() => <NewThreadModal />)
    await vi.waitFor(() =>
      expect(screen.getAllByLabelText(`Remove memory ${label}`)).toHaveLength(2)
    )
    answer({
      ok: {
        a: {
          title: "Trending page layout",
          description: "",
          timestampFormatted: "Yesterday",
          subjects: [],
        },
      },
    })
    await vi.waitFor(() =>
      expect(
        screen.getByLabelText("Remove memory Trending page layout")
      ).toBeVisible()
    )
    expect(screen.getByLabelText(`Remove memory ${label}`)).toBeVisible()
  })

  it("shows matches while the search is still looking for more (DITTO-5389)", () => {
    const initial = { ...mockSearchState }
    try {
      Object.assign(mockSearchState, { isSearching: true })
      render(() => <NewThreadModal />)
      fireEvent.input(screen.getByLabelText("Search subjects or memories"), {
        target: { value: "bud" },
      })
      flush()
      expect(screen.queryByRole("button", { name: /Budget/ })).toBeNull()
      vi.advanceTimersByTime(300)
      flush()
      expect(screen.getByRole("button", { name: "React" })).toBeVisible()
      expect(screen.getByRole("button", { name: /Budget/ })).toBeVisible()
      expect(screen.getByText("Searching...")).toBeVisible()
    } finally {
      Object.assign(mockSearchState, initial)
    }
  })

  it("does not say there are no results before the search is done", () => {
    const initial = { ...mockSearchState }
    try {
      Object.assign(mockSearchState, {
        isSearching: true,
        subjects: [],
        memories: [],
      })
      render(() => <NewThreadModal />)
      fireEvent.input(screen.getByLabelText("Search subjects or memories"), {
        target: { value: "bud" },
      })
      flush()
      vi.advanceTimersByTime(300)
      flush()
      expect(screen.getByText("Searching...")).toBeVisible()
      expect(screen.queryByText(/No results/)).toBeNull()
    } finally {
      Object.assign(mockSearchState, initial)
    }
  })

  it("keeps the query and restores keyboard focus on context search retry", () => {
    const initial = { ...mockSearchState }
    try {
      Object.assign(mockSearchState, {
        error: "Search failed. Please try again.",
        subjects: [],
        memories: [],
      })
      render(() => <NewThreadModal />)
      const input = screen.getByLabelText("Search subjects or memories")
      fireEvent.input(input, { target: { value: "Research" } })
      flush()
      vi.advanceTimersByTime(300)
      flush()
      const retry = screen.getByRole("button", { name: "Retry" })
      mockSearchState.search.mockClear()
      retry.focus()
      fireEvent.click(retry, { detail: 0 })
      flush()
      expect(mockSearchState.search).toHaveBeenCalledWith("Research")
      expect(input).toHaveValue("Research")
      expect(input).toHaveFocus()
    } finally {
      Object.assign(mockSearchState, initial)
    }
  })

  it.each(["top", "search"])("keeps long %s subjects removable", (source) => {
    const subject =
      source === "top" ? mockTopSubjects[0] : mockSearchState.subjects[0]
    const original = subject.subjectText
    const label = "M".repeat(90)
    try {
      subject.subjectText = label
      render(() => <NewThreadModal />)
      if (source === "search") {
        fireEvent.input(screen.getByLabelText("Search subjects or memories"), {
          target: { value: "MMM" },
        })
        flush()
        vi.advanceTimersByTime(300)
        flush()
      }
      const suggestion = screen.getByRole("button", { name: label })
      expect(suggestion).toHaveClass("max-w-full", "wrap-anywhere")
      fireEvent.click(suggestion)
      flush()
      const remove = screen.getByRole("button", {
        name: `Remove subject ${label}`,
      })
      expect(remove).toHaveClass("shrink-0")
      expect(remove.parentElement).toHaveClass("max-w-full")
      expect(remove.previousElementSibling).toHaveClass("min-w-0", "truncate")
      fireEvent.click(remove)
      flush()
      expect(suggestion).toHaveAttribute("aria-pressed", "false")
    } finally {
      subject.subjectText = original
    }
  })

  it("distinguishes a failed subject load from an empty list and preserves cached suggestions", () => {
    setTopRows([])
    render(() => <NewThreadModal />)
    expect(screen.getByText(/Just name it/)).toBeVisible()
    setTopError("unavailable")
    flush()
    expect(screen.queryByText(/Just name it/)).toBeNull()
    expect(screen.getByText("Couldn't load subjects")).toBeVisible()
    setTopRows(mockTopSubjects)
    flush()
    expect(screen.queryByText("Couldn't load subjects")).toBeNull()
    expect(screen.getByRole("button", { name: "Finance" })).toBeVisible()
  })

  it("retries top subjects once and returns keyboard focus to search on recovery", async () => {
    setTopRows([])
    setTopError("unavailable")
    let finish!: () => void
    refetchSubjects.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    render(() => <NewThreadModal />)
    const retry = screen.getByRole("button", { name: "Try again" })
    retry.focus()
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(retry, held)).toBe(false)
    expect(fireEvent.keyDown(retry, { ...held, isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(retry, { ...held, keyCode: 229 })).toBe(true)
    fireEvent.click(retry)
    flush()
    fireEvent.click(retry)
    expect(refetchSubjects).toHaveBeenCalledTimes(1)
    finish()
    await vi.waitFor(() => expect(retry).not.toBeDisabled())
    expect(retry).toHaveFocus()
    refetchSubjects.mockImplementationOnce(async () => {
      setTopError(null)
      setTopRows(mockTopSubjects)
    })
    fireEvent.click(retry)
    await vi.waitFor(() =>
      expect(screen.getByLabelText("Search subjects or memories")).toHaveFocus()
    )
    expect(screen.getByRole("button", { name: "Finance" })).toBeVisible()
  })

  it("shows every top subject instead of cutting the list off", () => {
    render(() => <NewThreadModal />)
    const list = screen.getByRole("button", {
      name: mockTopSubjects[0].subjectText,
    }).parentElement
    expect(list?.className).not.toMatch(/max-h-|overflow-/)
  })

  it("keeps the search text after adding a subject from search results", async () => {
    render(() => <NewThreadModal />)

    const input = screen.getByPlaceholderText("Search subjects or memories...")
    fireEvent.input(input, { target: { value: "rea" } })
    flush()

    vi.advanceTimersByTime(300)
    flush()
    expect(screen.getByRole("button", { name: "React" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "React" }))
    flush()

    expect(input).toHaveValue("rea")
    expect(screen.getByLabelText("Remove subject React")).toBeInTheDocument()
  })

  it.each([0, 1])(
    "returns focus to memory search only for a keyboard clear (click detail %i)",
    (detail) => {
      render(() => <NewThreadModal />)
      const input = screen.getByLabelText("Search subjects or memories")
      fireEvent.input(input, { target: { value: "rea" } })
      flush()
      const clear = screen.getByRole("button", { name: "Clear search" })
      clear.focus()
      fireEvent.click(clear, { detail })
      flush()
      expect(input).toHaveValue("")
      expect(clear).not.toBeInTheDocument()
      expect(document.activeElement === input).toBe(detail === 0)
    }
  )

  it.each([
    ["Remove subject Finance", "", /Finance/],
    ["Remove subject React", "rea", /React/],
    ["Remove memory Monthly budget review", "bud", /Budget/],
  ] as const)(
    "ignores held Enter after activating %s",
    (label, query, name) => {
      render(() => <NewThreadModal />)
      if (query) {
        fireEvent.input(screen.getByLabelText("Search subjects or memories"), {
          target: { value: query },
        })
        flush()
        vi.advanceTimersByTime(300)
        flush()
      }
      const suggestion = screen.getByRole("button", { name })
      fireEvent.click(suggestion)
      flush()
      const remove = screen.getByLabelText(label)
      remove.focus()
      fireEvent.click(remove, { detail: 0 })
      flush()
      expect(suggestion).toHaveFocus()
      // jsdom does not generate the native click for uncanceled Enter.
      const enter = (repeat: boolean) => {
        if (fireEvent.keyDown(suggestion, { key: "Enter", repeat }))
          fireEvent.click(suggestion)
        flush()
      }
      enter(true)
      expect(suggestion).toHaveAttribute("aria-pressed", "false")
      fireEvent.keyUp(suggestion, { key: "Enter" })
      enter(false)
      expect(suggestion).toHaveAttribute("aria-pressed", "true")
    }
  )

  it("keeps keyboard focus in the dialog while adding and removing context (DITTO-4334)", () => {
    render(() => <NewThreadModal />)
    const press = (name: string | RegExp) => {
      const button = screen.getByRole("button", { name })
      button.focus()
      fireEvent.click(button)
      flush()
    }
    const input = screen.getByPlaceholderText("Search subjects or memories...")
    fireEvent.input(input, { target: { value: "rea" } })
    flush()

    vi.advanceTimersByTime(300)
    flush()
    press("React")
    const react = screen.getByRole("button", { name: "React" })
    expect(react).toBeEnabled()
    expect(react).toHaveAttribute("aria-pressed", "true")
    expect(document.activeElement).toBe(react)

    press("Remove subject React")
    expect(react).toHaveAttribute("aria-pressed", "false")
    expect(document.activeElement).toBe(react)

    press("React")
    press("React")
    expect(screen.queryByLabelText("Remove subject React")).toBeNull()
    expect(document.activeElement).toBe(react)

    // The suggestion is no longer listed, so the search field takes focus.
    press("React")
    fireEvent.input(input, { target: { value: "r" } })
    flush()
    press("Remove subject React")
    expect(document.activeElement).toBe(input)
  })

  it("blocks modified or repeated Enter in the agent name", async () => {
    render(() => <NewThreadModal />)
    const name = screen.getByRole("textbox", { name: /^(Agent|Ditto) name$/ })
    fireEvent.keyDown(name, { key: "Enter", repeat: true })
    flush()
    expect(name).not.toHaveAttribute("aria-invalid", "true")
    fireEvent.input(name, { target: { value: "Draft agent" } })
    flush()
    for (const flag of ["shiftKey", "altKey", "ctrlKey", "metaKey", "repeat"]) {
      const event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Enter",
        [flag]: true,
      })
      name.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    await Promise.resolve()
    expect(mockCreateThread).not.toHaveBeenCalled()
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "keeps IME confirmation from saving or adding a note (%o)",
    async (composition) => {
      mockCreateThread.mockResolvedValue({ id: "thread-ime" })
      render(() => <NewThreadModal />)
      const name = screen.getByRole("textbox", { name: /^(Agent|Ditto) name$/ })
      const note = screen.getByLabelText("Add a note or instruction")
      const search = screen.getByLabelText("Search subjects or memories")
      const enter = (field: HTMLElement, modifiers: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "Enter",
          ...composition,
          ...modifiers,
        })
        field.dispatchEvent(event)
        flush()
        expect
          .soft(event.defaultPrevented)
          .toBe(field !== note && composition.keyCode === 229)
      }
      fireEvent.input(name, { target: { value: "研究" } })
      fireEvent.input(note, { target: { value: "資料" } })
      flush()
      enter(search)
      enter(note, { ctrlKey: true })
      enter(note, { metaKey: true })
      expect.soft(note).toHaveValue("資料")
      // A pending note would independently block a save.
      fireEvent.input(note, { target: { value: "" } })
      flush()
      enter(name)
      await Promise.resolve()
      expect(mockCreateThread).not.toHaveBeenCalled()
    }
  )

  it("distinguishes remove buttons for notes sharing the same first 50 characters", () => {
    render(() => <NewThreadModal />)
    const field = screen.getByLabelText("Add a note or instruction")
    const prefix = "Summarize upcoming team meetings and action items for "
    const monday = prefix + "Monday"
    const tuesday = prefix + "Tuesday"
    for (const value of [monday, tuesday]) {
      fireEvent.input(field, { target: { value } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Add note" }))
      flush()
    }

    fireEvent.click(
      screen.getByRole("button", { name: `Remove note ${tuesday}` })
    )
    flush()
    expect(screen.queryByText(tuesday)).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: `Remove note ${monday}` })
    ).toBeVisible()
  })

  it("moves keyboard focus to the note field after adding or removing a note (DITTO-4334)", () => {
    render(() => <NewThreadModal />)
    const field = screen.getByLabelText("Add a note or instruction")
    fireEvent.input(field, { target: { value: "Be brief" } })
    flush()

    const add = screen.getByRole("button", { name: "Add note" })
    add.focus()
    fireEvent.click(add)
    flush()
    expect(document.activeElement).toBe(field)

    const remove = screen.getByRole("button", { name: "Remove note Be brief" })
    remove.focus()
    fireEvent.click(remove)
    flush()
    expect(document.activeElement).toBe(field)
  })

  it("keeps the hidden note label inside the scrolling form (DITTO-5335)", () => {
    render(() => <NewThreadModal />)
    const label = screen.getByText("Add a note or instruction")
    expect(label).toHaveClass("sr-only")
    // An absolutely positioned label stretches the window unless the form
    // that scrolls is also the box it is positioned against.
    expect(label.closest(".overflow-y-auto")).toHaveClass("relative")
  })

  it("edits an added note by keyboard and keeps the others in place (DITTO-5123)", () => {
    render(() => <NewThreadModal />)
    const add = screen.getByLabelText("Add a note or instruction")
    for (const text of ["Alpha", "Bravo"]) {
      fireEvent.input(add, { target: { value: text } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Add note" }))
      flush()
    }
    fireEvent.click(screen.getByRole("button", { name: "Edit note Alpha" }))
    flush()
    const field = screen.getByRole("textbox", { name: "Edit note Alpha" })
    // The Enter that pressed Edit doesn't add line breaks while it is held.
    expect(fireEvent.keyDown(field, { key: "Enter", repeat: true })).toBe(false)
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true)
    fireEvent.input(field, { target: { value: "Alpha two" } })
    flush()
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
    flush()
    expect(field).not.toBeInTheDocument()
    const edit = screen.getByRole("button", { name: "Edit note Alpha two" })
    expect(edit).toHaveFocus()
    // Holding it on doesn't open the note again.
    expect(fireEvent.keyDown(edit, { key: "Enter", repeat: true })).toBe(false)
    expect(
      screen
        .getAllByRole("button", { name: /^Edit note/ })
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Edit note Alpha two", "Edit note Bravo"])
  })

  it.each(["Escape", "Cancel"])(
    "leaves one open note as it was on %s, and keeps the other open (DITTO-5132)",
    (way) => {
      render(() => <NewThreadModal />)
      const add = screen.getByLabelText("Add a note or instruction")
      for (const text of ["Alpha", "Bravo"]) {
        fireEvent.input(add, { target: { value: text } })
        flush()
        fireEvent.click(screen.getByRole("button", { name: "Add note" }))
        flush()
        fireEvent.click(
          screen.getByRole("button", { name: `Edit note ${text}` })
        )
        flush()
      }
      // Each open field says which note it is, also while it is retyped.
      const alpha = screen.getByRole("textbox", { name: "Edit note Alpha" })
      const bravo = screen.getByRole("textbox", { name: "Edit note Bravo" })
      for (const field of [alpha, bravo])
        fireEvent.input(field, { target: { value: "Changed" } })
      flush()
      expect(alpha).toHaveAccessibleName("Edit note Alpha")
      expect(screen.queryByRole("button", { name: /^Remove note/ })).toBeNull()

      // Escape that ends an input method's word isn't a cancel.
      fireEvent.keyDown(alpha, { key: "Escape", isComposing: true })
      flush()
      expect(alpha).toBeInTheDocument()

      if (way === "Escape")
        // Handled here, so the window doesn't close on it.
        expect(fireEvent.keyDown(alpha, { key: "Escape" })).toBe(false)
      else
        fireEvent.click(
          screen.getAllByRole("button", { name: "Cancel edit" })[0]!
        )
      flush()
      expect(alpha).not.toBeInTheDocument()
      const edit = screen.getByRole("button", { name: "Edit note Alpha" })
      expect(edit).toHaveFocus()
      expect(fireEvent.keyDown(edit, { key: "Escape", repeat: true })).toBe(
        false
      )
      expect(fireEvent.keyDown(edit, { key: "Escape" })).toBe(true)
      expect(
        screen.getByRole("button", { name: "Remove note Alpha" })
      ).toBeInTheDocument()
      expect(bravo).toHaveValue("Changed")
    }
  )

  it.each(["Add", "Remove"])(
    "blocks Enter carried from %s note without blocking intentional line breaks",
    (action) => {
      render(() => <NewThreadModal />)
      const field = screen.getByLabelText("Add a note or instruction")
      fireEvent.input(field, { target: { value: "Alpha" } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Add note" }))
      flush()
      if (action === "Remove") {
        fireEvent.input(field, { target: { value: "Bravo" } })
        flush()
        const remove = screen.getByRole("button", { name: "Remove note Alpha" })
        remove.focus()
        fireEvent.click(remove)
        flush()
      }
      expect(document.activeElement).toBe(field)
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(field, held)).toBe(false)
      expect(fireEvent.keyDown(field, held)).toBe(false)
      expect(fireEvent.keyDown(field, { ...held, isComposing: true })).toBe(
        true
      )
      expect(fireEvent.keyDown(field, { ...held, keyCode: 229 })).toBe(true)
      expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(field, held)).toBe(true)
    }
  )

  const editableAgent = (metadata: Session["metadata"] = {}): Session => ({
    id: "research-main",
    agentId: "research-agent",
    threadKind: "main",
    title: "Research",
    type: "chat",
    status: "active",
    pinned: false,
    metadata,
    createdAt: "2026-09-16T12:00:00Z",
    updatedAt: "2026-09-16T12:00:00Z",
  })

  it.each([
    ["", "Edit agent · -agent"],
    ["other", "Edit agent"],
  ])(
    "distinguishes namesakes in the editor only within the current Space (%s)",
    (kgId, heading) => {
      mockOpeningContext = "agent"
      mockEditingSession = editableAgent()
      const agent = {
        id: "research-agent",
        kind: "chat",
        name: "Research",
        metadata: {},
        kgId: "",
      }
      mockSidebarAgents = [agent, { ...agent, id: "research-other", kgId }]
      render(() => <NewThreadModal />)
      flush()
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument()
      expect(screen.getByRole("textbox", { name: "Agent name" })).toHaveValue(
        "Research"
      )
      expect(
        screen.getByRole("button", { name: "Save changes" })
      ).toBeDisabled()
    }
  )

  it.each(["projects", "skills"])(
    "keeps the distinguishing suffix in %s without changing the agent or editable name",
    async (kind) => {
      mockOpeningContext = "agent"
      mockEditingSession = editableAgent()
      const agent = {
        id: "research-agent",
        kind: "chat",
        name: "Research",
        metadata: {},
        kgId: "",
      }
      mockSidebarAgents = [agent, { ...agent, id: "research-other" }]
      render(() => <NewThreadModal />)
      flush()
      const input = screen.getByRole("textbox", { name: "Agent name" })
      fireEvent.click(screen.getByTestId(`edit-agent-${kind}-button`))
      const dialog = () => screen.getByTestId(`agent-${kind}-dialog`)
      await vi.waitFor(() => {
        flush()
        expect(dialog()).toBeInTheDocument()
      })
      expect(dialog()).toHaveTextContent("research-agent|Research · -agent")
      expect(input).toHaveValue("Research")
      const draft = "a".repeat(80)
      fireEvent.input(input, { target: { value: draft } })
      flush()
      expect(dialog()).toHaveTextContent(
        "research-agent|" + "a".repeat(50) + "… · -agent"
      )
      expect(input).toHaveValue(draft)
    }
  )

  it("enables Save changes only for a real edit and requires a name the agent already had (DITTO-3726)", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent({ description: "Finds papers" })
    mockUpdateThread.mockResolvedValue(undefined)
    render(() => <NewThreadModal />)
    const save = screen.getByRole("button", { name: "Save changes" })
    const name = screen.getByRole("textbox", { name: "Agent name" })
    expect(save).toBeDisabled()

    fireEvent.input(name, { target: { value: "Research team" } })
    flush()
    expect(save).not.toBeDisabled()

    // Typing the saved value back, or only padding it, is not an edit.
    fireEvent.input(name, { target: { value: " Research " } })
    flush()
    expect(save).toBeDisabled()

    // Clearing the name is caught inline instead of saving the old name.
    fireEvent.input(name, { target: { value: "   " } })
    flush()
    expect(save).toBeDisabled()
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Give this agent a name."
    )
    fireEvent.click(save)
    flush()
    await Promise.resolve()
    expect(mockUpdateThread).not.toHaveBeenCalled()

    fireEvent.input(name, { target: { value: "Research" } })
    flush()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(name).not.toHaveAttribute("aria-invalid")

    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Finds and summarizes papers" },
    })
    flush()
    expect(save).not.toBeDisabled()
    fireEvent.click(save)
    flush()
    await vi.waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledWith("research-main", {
        metadata: { description: "Finds and summarizes papers" },
      })
    )
  })

  it("refuses a name over 100 characters before creating (DITTO-5122)", async () => {
    mockOpeningContext = "agent"
    render(() => <NewThreadModal />)
    const name = screen.getByRole("textbox", { name: "Agent name" })
    const create = screen.getByRole("button", { name: "Create agent" })

    fireEvent.input(name, { target: { value: "a".repeat(101) } })
    flush()
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(name).toHaveAccessibleDescription(/characters or fewer/)
    expect(create).toBeDisabled()

    fireEvent.input(name, { target: { value: "a".repeat(100) } })
    flush()
    expect(name).not.toHaveAttribute("aria-invalid")
    expect(create).toBeEnabled()
  })

  it("asks for a name instead of creating an unnamed agent (DITTO-3766)", async () => {
    mockOpeningContext = "agent"
    render(() => <NewThreadModal />)
    const name = screen.getByRole("textbox", { name: "Agent name" })
    const create = screen.getByRole("button", { name: "Create agent" })
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(create).toBeEnabled()

    fireEvent.input(name, { target: { value: "   " } })
    flush()
    fireEvent.click(create)
    flush()
    await Promise.resolve()
    expect(mockCreateThread).not.toHaveBeenCalled()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Give this agent a name."
    )
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(name).toHaveFocus()

    fireEvent.input(name, { target: { value: "Research" } })
    flush()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(create).toBeEnabled()
  })

  it("previews role colors and shapes before a new agent has an id", () => {
    mockOpeningContext = "agent"
    render(() => <NewThreadModal />)
    const selected = (id: string) =>
      expect(screen.getByTestId(id)).toHaveAttribute("aria-checked", "true")
    typeInto("Agent name", "Music")
    selected("pixel-color-coral")
    selected("pixel-shape-ears")
    typeInto("Agent name", "Music lessons")
    selected("pixel-color-sky")
    selected("pixel-shape-round")
    fireEvent.click(screen.getByTestId("pixel-color-rose"))
    typeInto("Agent name", "Code")
    selected("pixel-color-rose")
    selected("pixel-shape-tall")
  })

  it.each([
    [{}, "ears", "tall"],
    [{ avatar: { shape: "bunny" } }, "bunny", "bunny"],
  ] as const)(
    "previews automatic avatar changes on rename and preserves explicit picks (%j)",
    (metadata, musicShape, codeShape) => {
      mockOpeningContext = "agent"
      mockEditingSession = editableAgent()
      mockSidebarAgents = [
        {
          id: "research-agent",
          kind: "chat",
          name: "Research",
          metadata,
          kgId: "",
        },
      ]
      render(() => <NewThreadModal />)
      typeInto("Agent name", "Music")
      const selected = (id: string) =>
        expect(screen.getByTestId(id)).toHaveAttribute("aria-checked", "true")
      selected("pixel-color-coral")
      selected(`pixel-shape-${musicShape}`)
      fireEvent.click(screen.getByTestId("pixel-color-sky"))
      typeInto("Agent name", "Code")
      selected("pixel-color-sky")
      selected(`pixel-shape-${codeShape}`)
    }
  )

  it("does not count picking an avatar and then the original back as an edit", () => {
    mockEditingSession = { ...editableAgent(), agentId: "main" }
    render(() => <NewThreadModal />)
    const save = screen.getByRole("button", { name: "Save changes" })
    const colors = within(
      screen.getByRole("radiogroup", { name: "Avatar color" })
    ).getAllByRole("radio")
    const original = colors.find(
      (radio) => radio.getAttribute("aria-checked") === "true"
    )!
    const other = colors.find((radio) => radio !== original)!
    fireEvent.click(other)
    flush()
    expect(save).not.toBeDisabled()
    fireEvent.click(original)
    flush()
    expect(save).toBeDisabled()
  })

  const typeInto = (name: string, value: string) => {
    fireEvent.input(screen.getByRole("textbox", { name }), {
      target: { value },
    })
    flush()
  }
  const saveChanges = () => {
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
  }

  it("keeps a name, tools and context changed elsewhere since it opened (DITTO-5182)", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent({
      description: "Finds papers",
      allowed_tools: ["search_web", "read_links"],
    })
    // Another tab limited the tools and added context in the meantime.
    mockReadMetadata.mockResolvedValue({
      description: "Finds papers",
      allowed_tools: ["search_web"],
      thought_train_id: 42,
      manual_title: true,
    })
    render(() => <NewThreadModal />)
    typeInto("Description", "Finds and reads papers")
    saveChanges()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
    expect(mockUpdateThread).toHaveBeenCalledExactlyOnceWith("research-main", {
      metadata: {
        description: "Finds and reads papers",
        thought_train_id: 42,
        manual_title: true,
      },
    })
  })

  it("sends only the tools when only the tools changed (DITTO-5182)", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent({ allowed_tools: ["search_web"] })
    render(() => <NewThreadModal />)
    fireEvent.click(screen.getByRole("radio", { name: /All tools/i }))
    flush()
    saveChanges()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
    expect(mockUpdateThread).toHaveBeenCalledExactlyOnceWith("research-main", {
      allowedTools: [],
    })
    expect(mockReadMetadata).not.toHaveBeenCalled()
  })

  it("adds a note to the context another tab created instead of replacing it (DITTO-5182)", async () => {
    mockEditingSession = editableAgent()
    mockReadMetadata.mockResolvedValue({ thought_train_id: 42 })
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ id: 9, reference_id: "server-note" }))
    )
    render(() => <NewThreadModal />)
    fireEvent.input(
      screen.getByPlaceholderText("e.g. Focus on my work experience in SF..."),
      { target: { value: "Use primary sources" } }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add note" }))
    flush()
    saveChanges()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
    expect(mockFetch).toHaveBeenCalledOnce()
    expect(String(mockFetch.mock.calls[0]![0])).toMatch(
      /\/thought-trains\/42\/items$/
    )
    expect(mockUpdateThread).not.toHaveBeenCalled()
  })

  it("saves nothing when the current agent can't be read (DITTO-5182)", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent()
    mockReadMetadata.mockRejectedValueOnce(new Error("Failed to read thread"))
    render(() => <NewThreadModal />)
    typeInto("Description", "Edited")
    saveChanges()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to update agent"
      )
    )
    expect(mockUpdateThread).not.toHaveBeenCalled()
    expect(mockCreateCloseHandler).not.toHaveBeenCalled()
  })

  describe("when the agent was deleted somewhere else (DITTO-5443)", () => {
    const deleted = () =>
      new DittoBackendError({
        status: 410,
        code: "agent_deleted",
        message: "deleted",
      })
    const expectRefused = async () => {
      await vi.waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(
          /This agent was deleted, so your changes weren't saved\.\s*Copy any text you want to keep before you close this window\./
        )
      )
      expect(mockDropDeletedChat).toHaveBeenCalledWith(
        "research-main",
        "agent",
        expect.anything()
      )
      expect(mockCreateCloseHandler).not.toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
    }
    beforeEach(() => {
      mockDropDeletedChat.mockReset()
      vi.mocked(toast.success).mockClear()
      mockOpeningContext = "agent"
    })

    it("stores no note, and keeps what was typed", async () => {
      mockEditingSession = editableAgent()
      mockReadMetadata.mockRejectedValueOnce(deleted())
      render(() => <NewThreadModal />)
      fireEvent.input(
        screen.getByPlaceholderText(
          "e.g. Focus on my work experience in SF..."
        ),
        { target: { value: "Use primary sources" } }
      )
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Add note" }))
      flush()
      saveChanges()
      await expectRefused()
      expect(mockFetch).not.toHaveBeenCalled()
      expect(screen.getByText("Use primary sources")).toBeVisible()
    })

    it("says so when a rename is refused", async () => {
      mockEditingSession = editableAgent()
      mockUpdateThread.mockRejectedValueOnce(deleted())
      render(() => <NewThreadModal />)
      typeInto("Agent name", "Renamed")
      saveChanges()
      await expectRefused()
      expect(screen.getByRole("textbox", { name: "Agent name" })).toHaveValue(
        "Renamed"
      )
    })

    it("says so when a picked model is refused", async () => {
      mockEditingSession = editableAgent()
      mockSaveModel.mockReset()
      mockSaveModel.mockRejectedValueOnce(deleted())
      render(() => <NewThreadModal />)
      fireEvent.click(
        await vi.waitFor(() =>
          screen.getByRole("button", { name: "Pick a model" })
        )
      )
      flush()
      saveChanges()
      await expectRefused()
    })
  })

  it("saves a picked model with Save changes, and says in the window when that fails (DITTO-5167)", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent()
    mockUpdateThread.mockResolvedValue(undefined)
    mockSaveModel.mockReset()
    mockSaveModel.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    render(() => <NewThreadModal />)
    const save = screen.getByRole("button", { name: "Save changes" })
    expect(save).toBeDisabled()
    fireEvent.click(
      await vi.waitFor(() =>
        screen.getByRole("button", { name: "Pick a model" })
      )
    )
    flush()
    expect(save).toBeEnabled()
    expect(mockSaveModel).not.toHaveBeenCalled()

    fireEvent.click(save)
    flush()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't change this agent's model"
      )
    )
    expect(mockCreateCloseHandler).not.toHaveBeenCalled()

    // With other edits, it says that those were saved.
    mockSaveModel.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Edited" },
    })
    flush()
    fireEvent.click(save)
    flush()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Saved agent details, but couldn’t change the model"
      )
    )

    fireEvent.click(save)
    flush()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
    expect(mockSaveModel).toHaveBeenCalledTimes(3)
  })

  it("shows a failed save in the window, and drops it once a save works (DITTO-5040)", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent()
    mockUpdateThread
      .mockRejectedValueOnce(new Error("Failed to update thread"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(undefined)
    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Edited" },
    })
    flush()
    const save = screen.getByRole("button", { name: "Save changes" })
    save.focus()

    fireEvent.click(save)
    flush()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to update agentYour changes aren't saved yet."
      )
    )
    expect(mockCreateCloseHandler).not.toHaveBeenCalled()

    // The next try starts clean, and says when the connection is the reason.
    fireEvent.click(save)
    flush()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/connection/i)
    )

    fireEvent.click(save)
    flush()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
    flush()
    expect(screen.queryByText("Failed to update agent")).toBeNull()
    expect(toast.success).toHaveBeenCalledWith("Agent updated")
    // A notification would wait until the window closed and then be wrong.
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("lets a still-unnamed chat stay unnamed until the person types one", () => {
    mockEditingSession = {
      ...editableAgent(),
      id: "child-chat",
      threadKind: "normal",
      title: "New Thread",
    }
    render(() => <NewThreadModal />)
    const save = screen.getByRole("button", { name: "Save changes" })
    const name = screen.getByRole("textbox", { name: "Chat name" })
    expect(name).toHaveValue("")
    expect(save).toBeDisabled()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    fireEvent.input(name, { target: { value: "Latency" } })
    flush()
    expect(save).not.toBeDisabled()
  })

  it("shows the agent's model and space only when editing an existing agent", async () => {
    mockOpeningContext = "agent"
    mockKgID = "app_1_owner"
    const created = render(() => <NewThreadModal />)
    expect(screen.queryByTestId("agent-model-field")).not.toBeInTheDocument()
    created.unmount()

    mockEditingSession = editableAgent()
    const edited = render(() => <NewThreadModal />)
    expect(
      await vi.waitFor(() => screen.getByTestId("agent-model-field"))
    ).toHaveTextContent("research-main|app_1_owner")
    // Publishing addresses the agent, not its main thread (DITTO-2182).
    expect(screen.getByTestId("agent-publish-section")).toHaveTextContent(
      "research-agent"
    )
    // The per-agent email address also addresses the agent (DITTO-3137).
    expect(screen.getByTestId("agent-email-section")).toHaveTextContent(
      "research-agent"
    )
    edited.unmount()

    // An unresolved space must not fall back to Main's agent.
    mockKgID = undefined
    render(() => <NewThreadModal />)
    // Past the first paint, when the field would show.
    vi.advanceTimersByTime(3000)
    flush()
    expect(screen.queryByTestId("agent-model-field")).not.toBeInTheDocument()
  })

  it("loads agent details and existing context without rewriting unchanged items", async () => {
    mockEditingSession = editableAgent({
      thought_train_id: 42,
      description: "Research papers",
      allowed_tools: ["search_web"],
      provider: "claude-code",
    })
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          thought_trains: [
            {
              id: 42,
              name: "Research",
              items: [
                {
                  id: 1,
                  item_type: "subject",
                  reference_id: "subject-1",
                  label: "Economics",
                },
                {
                  id: 2,
                  item_type: "note",
                  reference_id: "note-1",
                  label: "Sources",
                  content: "Always cite sources",
                },
              ],
            },
          ],
        })
      )
    )
    render(() => <NewThreadModal />)
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled()
    await vi.waitFor(() =>
      expect(screen.getByText("Always cite sources")).toBeInTheDocument()
    )
    expect(
      screen.getByLabelText("Remove subject Economics")
    ).toBeInTheDocument()
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Review primary sources" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    await vi.waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledExactlyOnceWith(
        "research-main",
        {
          metadata: {
            thought_train_id: 42,
            description: "Review primary sources",
            provider: "claude-code",
          },
        }
      )
    )
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  const savedNote = (item: object) =>
    new Response(
      JSON.stringify({
        thought_trains: [
          {
            id: 42,
            name: "Research",
            items: [{ id: 2, item_type: "note", ...item }],
          },
        ],
      })
    )

  it.each([
    {
      kind: "a note typed in the app",
      item: {
        reference_id: "note-1",
        label: "Always cite sorces",
        content: "Always cite sorces",
      },
      sent: { label: "Always cite sources", content: "Always cite sources" },
    },
    {
      kind: "a note with its own label",
      item: {
        reference_id: "safety-rule:1",
        label: "Safety rule",
        content: "Always cite sorces",
      },
      sent: { label: "Safety rule", content: "Always cite sources" },
    },
    {
      kind: "a note an agent saved in the label",
      item: { reference_id: "standing-note:1", label: "Always cite sorces" },
      sent: { label: "Always cite sources", content: "" },
    },
  ])("edits $kind in place and saves only that (DITTO-5123)", async (row) => {
    mockEditingSession = editableAgent({ thought_train_id: 42 })
    mockFetch
      .mockResolvedValueOnce(savedNote(row.item))
      .mockResolvedValueOnce(new Response("failed", { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 204 }))
    render(() => <NewThreadModal />)
    const save = screen.getByRole("button", { name: "Save changes" })
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Edit note Always cite sorces",
      })
    )
    flush()
    const field = screen.getByRole("textbox", {
      name: "Edit note Always cite sorces",
    })
    expect(field).toHaveFocus()
    expect(field).toHaveValue("Always cite sorces")
    expect(save).toBeDisabled()

    // The same text with spaces around it is not a change.
    fireEvent.input(field, { target: { value: "Always cite sorces\n" } })
    flush()
    expect(save).toBeDisabled()
    fireEvent.input(field, { target: { value: "Always cite sources\n" } })
    flush()
    expect(save).toBeEnabled()

    // Saving takes what is typed, without pressing Done first.
    fireEvent.click(save)
    flush()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to update Ditto"
      )
    )
    expect(mockUpdateThread).not.toHaveBeenCalled()
    expect(screen.getByText("Always cite sources")).toBeInTheDocument()

    fireEvent.click(save)
    flush()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
    // The agent itself didn't change, so nothing about it is written.
    expect(mockUpdateThread).not.toHaveBeenCalled()
    const writes = mockFetch.mock.calls.slice(1)
    expect(writes).toHaveLength(2)
    for (const [url, options] of writes) {
      expect(String(url)).toMatch(/\/thought-trains\/42\/items\/2\/content$/)
      expect(options.method).toBe("PATCH")
      expect(JSON.parse(options.body)).toEqual(row.sent)
    }
  })

  it("keeps the other blank note invalid after finishing one edit", () => {
    mockEditingSession = editableAgent({})
    render(() => <NewThreadModal />)
    const add = screen.getByLabelText("Add a note or instruction")
    for (const text of ["Alpha", "Bravo"]) {
      fireEvent.input(add, { target: { value: text } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Add note" }))
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Edit note " + text }))
      flush()
    }
    const fields = screen.getAllByRole("textbox", { name: /^Edit note / })
    for (const field of fields)
      fireEvent.input(field, { target: { value: "" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    for (const field of fields)
      expect(field).toHaveAttribute("aria-invalid", "true")
    fireEvent.input(fields[0]!, { target: { value: "Alpha fixed" } })
    flush()
    fireEvent.click(screen.getAllByRole("button", { name: "Done" })[0]!)
    flush()
    expect(fields[0]).not.toBeInTheDocument()
    expect(fields[1]).toHaveAttribute("aria-invalid", "true")
    expect(fields[1]).toHaveAccessibleDescription(
      "Write something, or cancel to keep the note as it was."
    )
  })

  it("refuses an emptied note until it is written or canceled (DITTO-5123)", async () => {
    mockEditingSession = editableAgent({ thought_train_id: 42 })
    mockFetch
      .mockResolvedValueOnce(
        savedNote({ reference_id: "n", label: "Be brief", content: "Be brief" })
      )
      .mockResolvedValue(new Response(null, { status: 204 }))
    render(() => <NewThreadModal />)
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit note Be brief" })
    )
    flush()
    const field = screen.getByRole("textbox", { name: "Edit note Be brief" })
    for (const button of ["Done", "Save changes"]) {
      fireEvent.input(field, { target: { value: "Be" } })
      flush()
      expect(field).not.toHaveAttribute("aria-invalid")
      fireEvent.input(field, { target: { value: "  " } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: button }))
      flush()
      expect(field).toHaveFocus()
      expect(field).toHaveAttribute("aria-invalid", "true")
      expect(field).toHaveAccessibleDescription(
        "Write something, or cancel to keep the note as it was."
      )
    }
    expect(mockFetch).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Remove note Be brief" })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
    expect(mockUpdateThread).not.toHaveBeenCalled()
    expect(mockFetch.mock.calls[1]![1].method).toBe("DELETE")
  })

  it("keeps unavailable context visible as an error and disables saves until a successful retry", async () => {
    mockEditingSession = editableAgent({ thought_train_id: 42 })
    mockFetch.mockResolvedValueOnce(
      new Response("unavailable", { status: 503 })
    )
    render(() => <NewThreadModal />)
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ditto context could not be loaded"
      )
    )
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled()
    expect(mockUpdateThread).not.toHaveBeenCalled()
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          thought_trains: [{ id: 42, name: "Research", items: [] }],
        })
      )
    )
    const retry = screen.getByRole("button", { name: "Retry loading context" })
    retry.focus()
    fireEvent.click(retry)
    flush()
    const loading = screen.getByText("Loading Ditto context...")
    expect(loading).toHaveAttribute("role", "status")
    await vi.waitFor(() =>
      expect(screen.getByLabelText("Search subjects or memories")).toHaveFocus()
    )
    expect(loading).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Edited after retry" },
    })
    flush()
    await vi.waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save changes" })
      ).not.toBeDisabled()
    )
  })

  it("returns focus to Retry after another failure unless focus moved", async () => {
    mockEditingSession = editableAgent({ thought_train_id: 42 })
    mockFetch.mockResolvedValue(new Response("unavailable", { status: 503 }))
    render(() => <NewThreadModal />)
    const retry = () =>
      screen.getByRole("button", { name: "Retry loading context" })
    await vi.waitFor(() => expect(retry()).toBeVisible())
    retry().focus()
    fireEvent.click(retry())
    flush()
    await vi.waitFor(() => expect(retry()).toHaveFocus())
    expect(fireEvent.keyDown(retry(), { key: "Enter", repeat: true })).toBe(
      false
    )
    expect(fireEvent.keyDown(retry(), { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(retry(), { key: " " })).toBe(true)

    fireEvent.click(retry())
    flush()
    const description = screen.getByRole("textbox", { name: "Description" })
    description.focus()
    await vi.waitFor(() => expect(retry()).toBeVisible())
    expect(description).toHaveFocus()
  })

  it("does not replace a missing existing train with a new empty configuration", async () => {
    mockEditingSession = editableAgent({ thought_train_id: 42 })
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ thought_trains: [] }))
    )
    render(() => <NewThreadModal />)
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toBeInTheDocument()
    )
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockUpdateThread).not.toHaveBeenCalled()
  })

  it("does not save a stale editor into a different Space", async () => {
    mockEditingSession = editableAgent()
    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Unsaved research details" },
    })
    flush()
    mockKgID = "app_other_space"
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to update Ditto"
      )
    )
    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockUpdateThread).not.toHaveBeenCalled()
    expect(mockCreateCloseHandler).not.toHaveBeenCalled()
  })

  it("preserves another member's context binding when editing shared-agent details", async () => {
    mockEditingSession = editableAgent({
      thought_train_id: 42,
      thought_train_owner_uid: "original-owner",
      provider: "claude-code",
    })
    render(() => <NewThreadModal />)
    expect(
      screen
        .getAllByRole("status")
        .some((status) =>
          status.textContent?.includes("context owned by another member")
        )
    ).toBe(true)
    expect(
      screen.queryByPlaceholderText("Search subjects or memories...")
    ).not.toBeInTheDocument()
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Shared research" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    await vi.waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledExactlyOnceWith(
        "research-main",
        {
          metadata: {
            thought_train_id: 42,
            thought_train_owner_uid: "original-owner",
            provider: "claude-code",
            description: "Shared research",
          },
        }
      )
    )
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("freezes editable controls during an in-flight save so late notes cannot be discarded", async () => {
    mockEditingSession = editableAgent()
    let finishSave!: () => void
    mockUpdateThread.mockReturnValue(
      new Promise<void>((resolve) => {
        finishSave = resolve
      })
    )
    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Edited before save" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    expect(screen.getByRole("textbox", { name: "Ditto name" })).toBeDisabled()
    expect(screen.getByRole("textbox", { name: "Description" })).toBeDisabled()
    expect(
      screen.getByPlaceholderText("Search subjects or memories...")
    ).toBeDisabled()
    expect(
      screen.getByPlaceholderText("e.g. Focus on my work experience in SF...")
    ).toBeDisabled()
    expect(screen.getByRole("button", { name: "Add note" })).toBeDisabled()
    await vi.waitFor(() => expect(mockUpdateThread).toHaveBeenCalled())
    finishSave()
    await vi.waitFor(() => expect(mockCreateCloseHandler).toHaveBeenCalled())
  })

  it("retries failed context writes without duplicating a successfully created train or losing connector metadata", async () => {
    mockEditingSession = editableAgent({
      provider: "claude-code",
      allowed_tools: ["search_web"],
    })
    mockFetch
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 77 })))
      .mockResolvedValueOnce(new Response("failed", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 78, reference_id: "server-note" }))
      )
    render(() => <NewThreadModal />)
    fireEvent.input(
      screen.getByPlaceholderText("e.g. Focus on my work experience in SF..."),
      { target: { value: "Use primary sources" } }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add note" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to update Ditto"
      )
    )
    expect(mockUpdateThread).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(mockCreateCloseHandler).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    flush()
    await vi.waitFor(() =>
      expect(mockUpdateThread).toHaveBeenCalledExactlyOnceWith(
        "research-main",
        {
          metadata: {
            provider: "claude-code",
            thought_train_id: 77,
          },
        }
      )
    )
    expect(mockFetch).toHaveBeenCalledTimes(3)
    expect(
      mockFetch.mock.calls.filter(([url]) =>
        String(url).endsWith("/thought-trains")
      )
    ).toHaveLength(1)
  })

  it("keeps the search text after adding a memory from search results", async () => {
    render(() => <NewThreadModal />)

    const input = screen.getByPlaceholderText("Search subjects or memories...")
    fireEvent.input(input, { target: { value: "bud" } })
    flush()

    vi.advanceTimersByTime(300)
    flush()
    expect(screen.getByRole("button", { name: /Budget/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Budget/i }))
    flush()

    expect(input).toHaveValue("bud")
    expect(
      screen.getByLabelText("Remove memory Monthly budget review")
    ).toBeInTheDocument()
  })

  it("focuses the main composer after creating an agent", async () => {
    mockCreateThread.mockResolvedValue({ id: "thread-123" })

    render(() => <NewThreadModal />)

    fireEvent.input(
      screen.getByRole("textbox", { name: /^(Agent|Ditto) name$/ }),
      {
        target: { value: "Research" },
      }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create Ditto" }))
    flush()
    await Promise.resolve()

    expect(mockCreateThread).toHaveBeenCalledOnce()
    expect(mockCreateThread).toHaveBeenCalledWith(
      expect.objectContaining({ allowedTools: [], welcome: true })
    )
    expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-123")
    expect(mockFocusMainInput).toHaveBeenCalledOnce()
  })

  it("keeps default permissions summarized until the user opens them", () => {
    mockOpeningContext = "agent"
    render(() => <NewThreadModal />)

    expect(screen.getByText("All current and future connections")).toBeVisible()
    expect(
      screen.getByRole("radiogroup", { name: "Tool access" })
    ).not.toBeVisible()

    fireEvent.click(screen.getByText("Tool permissions"))
    flush()

    expect(screen.getByRole("radio", { name: /All tools/i })).toHaveAttribute(
      "aria-checked",
      "true"
    )
  })

  it.each(["create", "edit"])(
    "protects an unadded note on %s until explicitly added or cleared",
    async (mode) => {
      mockOpeningContext = "agent"
      if (mode === "edit") mockEditingSession = editableAgent()
      mockCreateThread.mockResolvedValue({ id: "research-agent" })
      mockUpdateThread.mockResolvedValue(undefined)
      render(() => <NewThreadModal />)
      fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
        target: { value: "Research analyst" },
      })
      const note = screen.getByRole("textbox", {
        name: "Add a note or instruction",
      })
      const draft = "Check sources.\nInclude citations."
      fireEvent.input(note, { target: { value: draft } })
      flush()
      const submit = screen.getByRole("button", {
        name: mode === "create" ? "Create agent" : "Save changes",
      })
      expect(submit).toBeEnabled()
      fireEvent.click(submit)
      flush()
      expect(mockCreateThread).not.toHaveBeenCalled()
      expect(mockUpdateThread).not.toHaveBeenCalled()
      expect(mockFetch).not.toHaveBeenCalled()
      expect(mockCreateCloseHandler).not.toHaveBeenCalled()
      expect(note).toHaveValue(draft)
      expect(note).toHaveFocus()
      expect(note).toHaveAccessibleDescription(
        "Add this note or clear it before saving."
      )
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(note, held)).toBe(false)
      fireEvent.keyUp(note, { key: "Enter" })
      expect(fireEvent.keyDown(note, { key: "Enter" })).toBe(true)
      fireEvent.keyUp(note, { key: "Enter" })
      const name = screen.getByRole("textbox", { name: "Agent name" })
      name.focus()
      fireEvent.keyDown(name, { key: "Enter" })
      flush()
      expect(note).toHaveFocus()
      expect(fireEvent.keyDown(note, held)).toBe(false)
      fireEvent.keyUp(note, { key: "Enter" })
      expect(note).toHaveValue(draft)
      if (mode === "create") {
        fireEvent.click(screen.getByRole("button", { name: "Add note" }))
      } else {
        fireEvent.input(note, { target: { value: "" } })
      }
      flush()
      expect(note).not.toHaveAttribute("aria-invalid")
      expect(
        screen.queryByText("Add this note or clear it before saving.")
      ).toBeNull()
      fireEvent.click(submit)
      flush()
      await vi.waitFor(() =>
        expect(mockCreateCloseHandler).toHaveBeenCalledOnce()
      )
      if (mode === "create") {
        expect(mockCreateThread).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            thoughtTrainItems: [
              expect.objectContaining({ type: "note", content: draft }),
            ],
          })
        )
      } else {
        expect(mockUpdateThread).toHaveBeenCalledOnce()
        expect(mockFetch).not.toHaveBeenCalled()
      }
    }
  )

  it("adds multiline instructions without treating a normal Enter as submission", async () => {
    mockOpeningContext = "agent"
    mockCreateThread.mockResolvedValue({ id: "research-agent" })
    render(() => <NewThreadModal />)
    const input = screen.getByRole("textbox", {
      name: "Add a note or instruction",
    })
    const instructions =
      "Cite original sources.\nSeparate facts from assumptions."

    fireEvent.input(input, { target: { value: instructions } })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(input).toHaveValue(instructions)
    expect(
      screen.queryByRole("button", { name: /Remove note/i })
    ).not.toBeInTheDocument()
    expect(mockCreateThread).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true })
    flush()
    expect(input).toHaveValue("")
    expect(screen.getByRole("button", { name: "Add note" })).toBeDisabled()

    fireEvent.input(
      screen.getByRole("textbox", { name: /^(Agent|Ditto) name$/ }),
      {
        target: { value: "Research" },
      }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()
    await vi.waitFor(() =>
      expect(mockCreateThread).toHaveBeenCalledExactlyOnceWith({
        title: "Research",
        clientRequestID: expect.stringMatching(/^[0-9a-f-]{36}$/),
        thoughtTrainItems: [
          {
            type: "note",
            referenceId: expect.any(String),
            label: instructions.slice(0, 50),
            content: instructions,
          },
        ],
        allowedTools: [],
        welcome: true,
      })
    )
  })

  it("keeps an explicitly empty limited selection when switching modes", () => {
    mockOpeningContext = "agent"
    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "Research" },
    })
    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    const choose = (name: RegExp) => {
      fireEvent.click(screen.getByRole("radio", { name }))
      flush()
    }
    choose(/Limited access/i)
    const create = screen.getByRole("button", { name: "Create agent" })
    expect(create).toBeEnabled()
    for (const source of screen.getAllByRole("switch", { checked: true })) {
      fireEvent.click(source)
      flush()
    }
    expect(create).toBeDisabled()
    choose(/All tools/i)
    expect(create).toBeEnabled()
    choose(/Limited access/i)
    expect(create).toBeDisabled()
    expect(screen.queryAllByRole("switch", { checked: true })).toHaveLength(0)
  })

  it("restores limited tools after switching modes only within the same draft", async () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent({ allowed_tools: ["search_web"] })
    mockUpdateThread.mockResolvedValue(undefined)
    const editor = render(() => <NewThreadModal />)
    const save = screen.getByRole("button", { name: "Save changes" })
    const choose = (name: RegExp) => {
      fireEvent.click(screen.getByRole("radio", { name }))
      flush()
    }
    choose(/All tools/i)
    expect(save).toBeEnabled()
    choose(/Limited access/i)
    expect.soft(save).toBeDisabled()
    expect
      .soft(screen.getByRole("switch", { name: "GitHub" }))
      .not.toBeChecked()

    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "Research team" },
    })
    flush()
    fireEvent.click(save)
    flush()
    await Promise.resolve()
    expect
      .soft(mockUpdateThread)
      .toHaveBeenCalledExactlyOnceWith("research-main", {
        title: "Research team",
      })
    editor.unmount()

    mockEditingSession = null
    render(() => <NewThreadModal />)
    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    choose(/Limited access/i)
    expect(screen.getByRole("switch", { name: "GitHub" })).toBeChecked()
  })

  it("retains and saves a fixed allowlist after collapsing tool permissions", async () => {
    mockCreateThread.mockResolvedValue({ id: "thread-123" })
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /GitHub/i }))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: /Disable Get File Contents/i })
    )
    flush()
    const limitedAccess = screen.getByRole("radio", {
      name: /Limited access/i,
    })
    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    expect(
      screen.getByRole("radio", { name: /Limited access/i })
    ).not.toBeVisible()
    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    expect(screen.getByRole("radio", { name: /Limited access/i })).toBe(
      limitedAccess
    )
    expect(
      screen.getByRole("button", { name: /Enable Get File Contents/i })
    ).toBeInTheDocument()
    fireEvent.input(
      screen.getByRole("textbox", { name: /^(Agent|Ditto) name$/ }),
      {
        target: { value: "Research" },
      }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create Ditto" }))
    flush()
    await Promise.resolve()

    expect(mockCreateThread).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedTools: [
          "search_web",
          "read_links",
          "browser_navigate",
          "create_image",
          "fetch_memories",
          "create_workflow",
          "artifacts",
          "generate_docx",
          "gen_ui",
          "discover_capabilities",
          "file_feedback_for_team",
          "composio__notion__notion_search_pages",
          "composio__notion__notion_create_page",
          "composio__notion__notion_delete_page",
          "composio__jira__jira_search_issues",
          "composio__jira__jira_delete_issue",
        ],
      })
    )
  })

  it("keeps individual tool controls behind a source disclosure", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    flush()

    expect(
      screen.queryByRole("button", { name: /Disable Get File Contents/i })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("switch", { name: "GitHub" })).toBeChecked()

    fireEvent.click(screen.getByRole("button", { name: /GitHub/i }))
    flush()

    expect(
      screen.getByRole("button", { name: /Disable Get File Contents/i })
    ).toBeInTheDocument()
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0)
  })

  it("organizes Ditto tools into capability disclosures", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Ditto tools/i }))
    flush()

    expect(
      screen.getByRole("switch", { name: "Browser category" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Memory category" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Research category" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Images category" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Documents category" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Workflows category" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "App assistance category" })
    ).toBeChecked()
    expect(screen.queryByText("More")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Disable Browser Navigate" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /^Browser/ }))
    flush()

    expect(
      screen.getByRole("button", { name: "Disable Browser Navigate" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Disable Fetch Memories" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch", { name: "Browser category" }))
    flush()

    expect(
      screen.getByRole("button", { name: "Enable Browser Navigate" })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /^Memory/ }))
    flush()

    expect(
      screen.queryByRole("button", { name: "Enable Browser Navigate" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Disable Fetch Memories" })
    ).toBeInTheDocument()
  })

  it("organizes connected apps into app and action controls", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    flush()
    expect(screen.getByRole("switch", { name: "Connected apps" })).toBeChecked()
    expect(screen.queryByText("Notion")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Connected apps/i }))
    flush()

    expect(
      screen.getByRole("switch", {
        name: "Read-only connected app tools",
      })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Write connected app tools" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", {
        name: "Destructive connected app tools",
      })
    ).toBeChecked()
    expect(screen.getByRole("switch", { name: "Notion actions" })).toBeChecked()
    expect(screen.getByRole("switch", { name: "Jira actions" })).toBeChecked()
    expect(
      screen.queryByRole("button", { name: "Disable Create Page" })
    ).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Destructive connected app tools",
      })
    )
    flush()

    fireEvent.click(screen.getByRole("button", { name: /Notion/ }))
    flush()

    expect(
      screen.getByRole("switch", { name: "Notion Read-only actions" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Notion Write actions" })
    ).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Notion Destructive actions" })
    ).not.toBeChecked()
    expect(
      screen.getByRole("button", { name: "Enable Delete Page" })
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("switch", { name: "Notion Write actions" })
    )
    flush()
    expect(
      screen.getByRole("button", { name: "Enable Create Page" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Disable Search Pages" })
    ).toBeInTheDocument()
  })

  it("re-enables an access level only for apps that are already on", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByText("Tool permissions"))
    flush()
    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Connected apps/i }))
    flush()

    fireEvent.click(screen.getByRole("switch", { name: "Jira actions" }))
    flush()
    expect(
      screen.getByRole("switch", { name: "Jira actions" })
    ).not.toBeChecked()

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Destructive connected app tools",
      })
    )
    flush()
    expect(
      screen.getByRole("switch", {
        name: "Destructive connected app tools",
      })
    ).not.toBeChecked()

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Destructive connected app tools",
      })
    )
    flush()
    expect(
      screen.getByRole("switch", {
        name: "Destructive connected app tools",
      })
    ).toBeChecked()
    expect(screen.getByRole("switch", { name: "Notion actions" })).toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Jira actions" })
    ).not.toBeChecked()

    fireEvent.click(screen.getByRole("button", { name: /Jira/ }))
    flush()
    expect(
      screen.getByRole("switch", { name: "Jira Read-only actions" })
    ).not.toBeChecked()
    expect(
      screen.getByRole("switch", { name: "Jira Destructive actions" })
    ).not.toBeChecked()
    expect(
      screen.getByRole("button", { name: "Enable Delete Issue" })
    ).toBeInTheDocument()
  })

  it("exposes Projects and Skills controls when editing an agent or Main Ditto, but not when creating or renaming a child chat", () => {
    // Creating a new agent: no Projects/Skills buttons yet.
    mockEditingSession = null
    render(() => <NewThreadModal />)
    flush()
    expect(screen.queryByTestId("edit-agent-projects-button")).toBeNull()
    expect(screen.queryByTestId("edit-agent-skills-button")).toBeNull()

    // Editing Main Ditto: Projects and Skills are available inside the editor.
    mockEditingSession = {
      id: "main",
      type: "chat",
      title: "Ditto",
      status: "active",
      pinned: false,
      agentId: "main",
      threadKind: "main",
      createdAt: "2026-11-24T00:00:00Z",
      updatedAt: "2026-11-24T00:00:00Z",
    }
    const { unmount } = render(() => <NewThreadModal />)
    flush()
    expect(screen.getByTestId("edit-agent-projects-button")).toBeInTheDocument()
    expect(screen.getByTestId("edit-agent-skills-button")).toBeInTheDocument()
    unmount()

    // Renaming a child chat: no agent capability controls.
    mockEditingSession = {
      id: "child-1",
      type: "chat",
      title: "Quick question",
      status: "active",
      pinned: false,
      agentId: "main",
      threadKind: "normal",
      createdAt: "2026-11-24T00:00:00Z",
      updatedAt: "2026-11-24T00:00:00Z",
    }
    render(() => <NewThreadModal />)
    flush()
    expect(screen.queryByTestId("edit-agent-projects-button")).toBeNull()
    expect(screen.queryByTestId("edit-agent-skills-button")).toBeNull()
  })

  it("keeps large agent labels inside the space between their icons", () => {
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent()
    render(() => <NewThreadModal />)
    flush()
    for (const row of [
      screen.getByTestId("edit-agent-projects-button"),
      screen.getByTestId("edit-agent-skills-button"),
      screen.getByText("Tool permissions").closest("summary"),
    ]) {
      expect(row).toHaveClass("gap-[min(0.75rem,12px)]", "px-[min(1rem,16px)]")
      expect(row?.querySelector(".flex-1")).toHaveClass(
        "min-w-0",
        "wrap-anywhere"
      )
    }
  })

  it.each(["skills", "projects"])(
    "ignores Enter held when focus returns to the %s button",
    (kind) => {
      mockOpeningContext = "agent"
      mockEditingSession = editableAgent()
      render(() => <NewThreadModal />)
      flush()
      const trigger = screen.getByTestId(`edit-agent-${kind}-button`)
      trigger.focus()
      expect(fireEvent.keyDown(trigger, { key: "Enter", repeat: true })).toBe(
        false
      )
      fireEvent.keyUp(trigger, { key: "Enter" })
      expect(fireEvent.keyDown(trigger, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(trigger, { key: " " })).toBe(true)
    }
  )

  it("opens Projects in personal space and closes/hides capability dialogs if the active space changes or mismatches", async () => {
    mockKgID = ""
    setMockKgVersion((v) => v + 1)
    mockEditingSession = {
      id: "main",
      type: "chat",
      title: "Ditto",
      status: "active",
      pinned: false,
      agentId: "main",
      threadKind: "main",
      createdAt: "2026-11-24T00:00:00Z",
      updatedAt: "2026-11-24T00:00:00Z",
    }

    const { unmount } = render(() => <NewThreadModal />)
    flush()
    fireEvent.click(screen.getByTestId("edit-agent-projects-button"))
    flush()
    await vi.waitFor(() => {
      flush()
      expect(screen.getByTestId("agent-projects-dialog")).toBeInTheDocument()
    })

    // Switching active space while open unmounts the dialog and hides capability buttons for the stale session.
    mockKgID = "kg-other"
    setMockKgVersion((v) => v + 1)
    flush()
    expect(screen.queryByTestId("agent-projects-dialog")).toBeNull()
    expect(screen.queryByTestId("edit-agent-projects-button")).toBeNull()
    expect(screen.queryByTestId("edit-agent-skills-button")).toBeNull()

    // Switching back to the session's original space restores the buttons without reviving the closed dialog.
    mockKgID = ""
    setMockKgVersion((v) => v + 1)
    flush()
    expect(screen.getByTestId("edit-agent-projects-button")).toBeInTheDocument()
    expect(screen.queryByTestId("agent-projects-dialog")).toBeNull()
    unmount()

    // A session explicitly scoped to a different graph never exposes capability controls.
    mockKgID = "kg-current"
    setMockKgVersion((v) => v + 1)
    mockEditingSession = {
      ...mockEditingSession,
      id: "agent-other",
      agentId: "agent-other",
      kgID: "kg-stale",
    }
    render(() => <NewThreadModal />)
    flush()
    expect(screen.queryByTestId("edit-agent-projects-button")).toBeNull()
    expect(screen.queryByTestId("edit-agent-skills-button")).toBeNull()
  })

  it("keeps Tool permissions open through repeated Enter", () => {
    mockOpeningContext = "agent"
    render(() => <NewThreadModal />)
    flush()
    const summary = screen.getByText("Tool permissions").closest("summary")
    if (!summary) throw new Error("Missing Tool permissions summary")
    const enter = (repeat: boolean) => {
      if (fireEvent.keyDown(summary, { key: "Enter", repeat }))
        fireEvent.click(summary)
      flush()
    }
    enter(false)
    expect(summary.closest("details")).toHaveAttribute("open")
    enter(true)
    expect(summary.closest("details")).toHaveAttribute("open")
    enter(false)
    expect(summary.closest("details")).not.toHaveAttribute("open")
  })

  it("defers tool discovery until Tool permissions is opened when creating a new agent", () => {
    mockOpeningContext = "agent"
    render(() => <NewThreadModal />)
    flush()

    expect(mockToolsEnabled).toHaveBeenCalledWith(false)
    expect(mockToolsEnabled).not.toHaveBeenCalledWith(true)
  })

  it("opens optimistically before createThread resolves and reconciles to the server session id", async () => {
    mockOpeningContext = "agent"
    let resolveCreate!: (session: Partial<Session>) => void
    mockCreateThread.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )
    const closeSpy = vi.fn()
    mockCreateCloseHandler.mockReturnValue(closeSpy)

    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "Speedy" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()

    // Before the server responds: modal is already closed and an optimistic
    // agent thread is active.
    expect(closeSpy).toHaveBeenCalledOnce()
    expect(mockSetActiveThreadId).toHaveBeenCalledTimes(1)
    const optimisticId = mockSetActiveThreadId.mock.calls[0]![0] as string
    expect(optimisticId).toMatch(/^optimistic-agent:/)

    await Promise.resolve()
    expect(mockFocusMainInput).toHaveBeenCalledOnce()

    // Once the server confirms, reconcile to the authoritative thread id.
    resolveCreate({ id: "server-agent-1", title: "Speedy" })
    await Promise.resolve()
    await Promise.resolve()

    expect(mockSetActiveThreadId).toHaveBeenLastCalledWith("server-agent-1")
    expect(toast.success).toHaveBeenCalledWith("Agent created")
  })

  it("rolls back the optimistic agent and restores the previous thread when creation fails", async () => {
    mockOpeningContext = "agent"
    mockActiveThreadId = "existing-thread"
    let rejectCreate!: (error: Error) => void
    mockCreateThread.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectCreate = reject
        })
    )

    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "Doomed" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()

    const optimisticId = mockSetActiveThreadId.mock.calls[0]![0] as string
    expect(optimisticId).toMatch(/^optimistic-agent:/)

    rejectCreate(new Error("boom"))
    await Promise.resolve()
    await Promise.resolve()

    expect(mockSetActiveThreadId).toHaveBeenLastCalledWith("existing-thread")
    expect(mockOpenModal).toHaveBeenCalledExactlyOnceWith(1, undefined, "agent")
    expect(toast.success).not.toHaveBeenCalled()
  })

  const nameField = () =>
    screen.getByRole<HTMLInputElement>("textbox", { name: "Agent name" })
  /** Creates an agent that fails, and waits for the form to be asked back. */
  const failCreation = async (name: string, error: unknown) => {
    mockOpeningContext = "agent"
    mockCreateThread.mockRejectedValueOnce(error)
    const view = render(() => <NewThreadModal />)
    fireEvent.input(nameField(), { target: { value: name } })
    flush()
    return {
      create: async () => {
        fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
        flush()
        view.unmount()
        await vi.waitFor(() => expect(mockOpenModal).toHaveBeenCalled())
        mockModalOpen = true
      },
    }
  }
  const createdRequestId = (call: number) =>
    mockCreateThread.mock.calls[call]![0].clientRequestID as string

  it("brings back everything typed when creation fails (DITTO-5280)", async () => {
    const { create } = await failCreation(
      "Doomed",
      new TypeError("Failed to fetch")
    )
    fireEvent.input(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Plans my trips" },
    })
    fireEvent.input(screen.getByLabelText("Add a note or instruction"), {
      target: { value: "Window seats only" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add note" }))
    flush()
    await create()

    const second = render(() => <NewThreadModal />)
    flush()
    expect(nameField().value).toBe("Doomed")
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Description" })
        .value
    ).toBe("Plans my trips")
    expect(screen.getByText("Window seats only")).toBeTruthy()
    const alert = screen.getByRole("alert")
    expect(alert.textContent).toContain("Failed to create agent")
    expect(alert.textContent).toContain("Check your connection and try again.")
    expect(toast.error).not.toHaveBeenCalled()

    // A refused or lost request made nothing: this is a new one.
    mockCreateThread.mockResolvedValueOnce({ id: "real", title: "Doomed" })
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()
    expect(createdRequestId(1)).not.toBe(createdRequestId(0))
    second.unmount()

    mockModalOpen = true
    render(() => <NewThreadModal />)
    flush()
    expect(nameField().value).toBe("")
  })

  it("forgets the kept text once it is discarded (DITTO-5280)", async () => {
    await (await failCreation("Doomed", new Error("boom"))).create()
    const second = render(() => <NewThreadModal />)
    flush()
    expect(screen.getByRole("alert").textContent).toContain(
      "Nothing was lost. Try again in a moment."
    )
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await vi.waitFor(() => expect(mockModalOpen).toBe(false))
    second.unmount()

    mockModalOpen = true
    render(() => <NewThreadModal />)
    flush()
    expect(nameField().value).toBe("")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("keeps the text out of another Space (DITTO-5280)", async () => {
    await (await failCreation("Doomed", new Error("boom"))).create()
    mockKgID = "team-kg"
    render(() => <NewThreadModal />)
    flush()
    expect(nameField().value).toBe("")
  })

  it("explains a timed-out creation in the form (DITTO-4373)", async () => {
    mockActiveThreadId = "existing-thread"
    const { create } = await failCreation(
      "Slowpoke",
      new DOMException("signal timed out", "TimeoutError")
    )
    await create()
    expect(mockSetActiveThreadId).toHaveBeenLastCalledWith("existing-thread")
    render(() => <NewThreadModal />)
    flush()
    expect(screen.getByRole("alert").textContent).toContain(
      "Creating Slowpoke is taking too long"
    )
  })

  it("repeats an unconfirmed creation with the same id, so it can't make two (DITTO-5280)", async () => {
    const offline = () =>
      new CreationUnconfirmedError("offline", {
        cause: new TypeError("Failed to fetch"),
      })
    await (await failCreation("Maybe", offline())).create()
    const second = render(() => <NewThreadModal />)
    flush()
    const alert = screen.getByRole("alert")
    expect(alert.textContent).toContain(
      "Couldn't confirm that Maybe was created"
    )
    expect(alert.textContent).toContain("look for it in your agents")

    mockOpenModal.mockClear()
    mockCreateThread.mockRejectedValueOnce(offline())
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()
    second.unmount()
    expect(createdRequestId(1)).toBe(createdRequestId(0))
    await vi.waitFor(() => expect(mockOpenModal).toHaveBeenCalled())

    // Other details are another agent.
    mockModalOpen = true
    mockCreateThread.mockResolvedValueOnce({ id: "real", title: "Maybe 2" })
    render(() => <NewThreadModal />)
    fireEvent.input(nameField(), { target: { value: "Maybe 2" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()
    expect(createdRequestId(2)).not.toBe(createdRequestId(0))
  })

  it("starts empty when the unconfirmed agent turned up after all (DITTO-5280)", async () => {
    await (
      await failCreation("Maybe", new CreationUnconfirmedError("offline"))
    ).create()
    mockSidebarAgents = [
      {
        id: `created-${createdRequestId(0)}`,
        kind: "chat",
        name: "Maybe",
        metadata: {},
        kgId: "",
      },
    ]
    render(() => <NewThreadModal />)
    flush()
    expect(nameField().value).toBe("")
  })

  it("doesn't open a window over what the person moved on to (DITTO-5280)", async () => {
    mockOpeningContext = "agent"
    let rejectCreate!: (error: Error) => void
    mockCreateThread.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectCreate = reject
        })
    )
    render(() => <NewThreadModal />)
    fireEvent.input(nameField(), { target: { value: "Doomed" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()
    mockActiveThreadId = "other-agent-thread"
    rejectCreate(new Error("boom"))

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    expect(mockOpenModal).not.toHaveBeenCalled()
    const options = vi.mocked(toast.error).mock.calls[0]![1]!
    expect(options.action).toMatchObject({ label: "Open form" })
    options.action!.onClick!(new MouseEvent("click"))
    expect(mockOpenModal).toHaveBeenCalledOnce()
  })

  it("offers what was typed for an agent that could not be created (DITTO-5034)", async () => {
    mockOpeningContext = "agent"
    mockActiveThreadId = "existing-thread"
    let rejectCreate!: (error: Error) => void
    mockCreateThread.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectCreate = reject
        })
    )

    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "Doomed" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()
    const optimisticId = mockSetActiveThreadId.mock.calls[0]![0] as string
    saveDraft(
      {
        accountVersion: 0,
        uid: "user-123",
        agentID: optimisticId,
        kgID: "",
        localOnly: true,
      },
      { prompt: "Half a thought", updatedAt: Date.now() }
    )
    rejectCreate(new Error("boom"))

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    expect(toast.error).toHaveBeenCalledWith(
      "Failed to create agent",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Copy message" }),
        cancel: expect.objectContaining({ label: "Open form" }),
      })
    )
  })

  it("does not override activeThreadId when the user switches chats before creation settles", async () => {
    mockOpeningContext = "agent"
    let resolveCreate!: (session: Partial<Session>) => void
    mockCreateThread.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )

    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "Background" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()

    // Simulate user navigating to another chat while POST is in flight.
    mockActiveThreadId = "other-agent-thread"

    resolveCreate({ id: "server-bg-1", title: "Background" })
    await Promise.resolve()
    await Promise.resolve()

    expect(mockSetActiveThreadId).toHaveBeenCalledTimes(1)
    expect(mockActiveThreadId).toBe("other-agent-thread")
  })

  it("unregisters optimistic thread metadata when graph scope changes before resolve", async () => {
    mockOpeningContext = "agent"
    mockUnregisterThreadMetadata.mockClear()
    let resolveCreate!: (session: Partial<Session>) => void
    mockCreateThread.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )

    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "CrossGraphSuccess" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()

    const optSuccessId = mockSetActiveThreadId.mock.calls.at(-1)![0] as string
    mockKgID = "other-kg"
    resolveCreate({ id: "server-other-1", title: "CrossGraphSuccess" })
    await Promise.resolve()
    await Promise.resolve()

    expect(mockUnregisterThreadMetadata).toHaveBeenCalledWith(
      optSuccessId,
      optSuccessId
    )
  })

  it("unregisters optimistic thread metadata when graph scope changes before reject", async () => {
    mockOpeningContext = "agent"
    mockUnregisterThreadMetadata.mockClear()
    let rejectCreate!: (error: Error) => void
    mockCreateThread.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectCreate = reject
        })
    )

    render(() => <NewThreadModal />)
    fireEvent.input(screen.getByRole("textbox", { name: "Agent name" }), {
      target: { value: "CrossGraphFail" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
    flush()

    const optFailId = mockSetActiveThreadId.mock.calls.at(-1)![0] as string
    mockKgID = "other-kg"
    rejectCreate(new Error("boom"))
    await Promise.resolve()
    await Promise.resolve()

    expect(mockUnregisterThreadMetadata).toHaveBeenCalledWith(
      optFailId,
      optFailId
    )
  })

  it("closes immediately when clean and confirms before discarding unsaved agent edits (DITTO-4030)", async () => {
    const closeHandler = vi.fn()
    mockCreateCloseHandler.mockReturnValue(closeHandler)
    mockOpeningContext = "agent"
    mockEditingSession = editableAgent({ description: "Initial description" })

    const first = render(() => <NewThreadModal />)

    // Clean form closes immediately without a discard prompt.
    fireEvent.click(screen.getByRole("button", { name: "Dismiss modal" }))
    flush()
    expect(mockRequestConfirmation).not.toHaveBeenCalled()
    expect(closeHandler).toHaveBeenCalledTimes(1)
    expect(mockSetEditingSession).toHaveBeenCalledWith(null)
    first.unmount()

    closeHandler.mockClear()
    mockSetEditingSession.mockClear()
    mockRequestConfirmation.mockReset()
    let resolveConfirm!: (confirmed: boolean) => void
    mockRequestConfirmation.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveConfirm = resolve
        })
    )

    render(() => <NewThreadModal />)
    const description = screen.getByRole("textbox", { name: "Description" })
    fireEvent.input(description, { target: { value: "escape-test" } })
    flush()

    // Dirty dismiss opens one discard confirmation; repeated dismiss does not stack.
    fireEvent.click(screen.getByRole("button", { name: "Dismiss modal" }))
    fireEvent.click(screen.getByRole("button", { name: "Dismiss modal" }))
    flush()
    expect(mockRequestConfirmation).toHaveBeenCalledTimes(1)
    expect(mockRequestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({
        drawerPriority: true,
        title: "Discard unsaved changes?",
        confirmLabel: "Discard changes",
        cancelLabel: "Keep editing",
        variant: "destructive",
      })
    )
    expect(closeHandler).not.toHaveBeenCalled()

    // Choosing "Keep editing" keeps the dialog open with edits intact.
    resolveConfirm(false)
    await Promise.resolve()
    await Promise.resolve()
    flush()
    expect(closeHandler).not.toHaveBeenCalled()
    expect(description).toHaveValue("escape-test")

    // Reverting to the saved value makes the form clean again.
    fireEvent.input(description, { target: { value: "Initial description" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Dismiss modal" }))
    flush()
    expect(mockRequestConfirmation).toHaveBeenCalledTimes(1)
    expect(closeHandler).toHaveBeenCalledTimes(1)
  })

  it("prompts before discarding unsubmitted note draft text or closing via Cancel (DITTO-4030)", async () => {
    const closeHandler = vi.fn()
    mockCreateCloseHandler.mockReturnValue(closeHandler)
    mockEditingSession = editableAgent()
    mockRequestConfirmation
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)

    render(() => <NewThreadModal />)
    const noteInput = screen.getByRole("textbox", {
      name: "Add a note or instruction",
    })
    fireEvent.input(noteInput, {
      target: { value: "Remember quarterly goals" },
    })
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(mockRequestConfirmation).toHaveBeenCalledTimes(1)
    expect(closeHandler).not.toHaveBeenCalled()
    expect(noteInput).toHaveValue("Remember quarterly goals")

    fireEvent.click(screen.getByRole("button", { name: "Dismiss modal" }))
    flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(mockRequestConfirmation).toHaveBeenCalledTimes(2)
    expect(closeHandler).toHaveBeenCalledTimes(1)
    expect(mockSetEditingSession).toHaveBeenCalledWith(null)
  })
})

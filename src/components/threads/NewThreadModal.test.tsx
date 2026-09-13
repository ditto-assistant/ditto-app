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
const mockPolicyUpdate = vi.fn()
const mockPolicyReset = vi.fn()
const mockSaveAgentModelPolicy = vi.fn()
const mockUseModelPolicy = vi.fn()
const mockModelPolicyState = {
  policy: {
    model: "openai/gpt-5.6-luna",
    mode: "single",
    fusionModels: [],
    reasoningEffort: "medium",
    routingMode: "balanced",
    keyMode: "all",
    keyProviders: [],
  },
  inherited: true,
}
let mockEditingSession: {
  id: string
  agentId?: string
  title?: string
  metadata?: Record<string, unknown>
} | null = null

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
    Cpu: Icon,
    FileText: Icon,
    Lightbulb: Icon,
    RotateCcw: Icon,
    Search: Icon,
    Tag: Icon,
    X: Icon,
    Check: Icon,
    ChevronDown: Icon,
    Lock: Icon,
    Wrench: Icon,
  }
})

vi.mock("@/hooks/useModelPolicy", () => ({
  useModelPolicy: (agentId: () => string) => {
    mockUseModelPolicy(agentId)
    return {
      agentId,
      policy: () => mockModelPolicyState.policy,
      isPending: () => false,
      isError: () => false,
      inherited: () => mockModelPolicyState.inherited,
      isSaving: () => false,
      pendingModel: () => undefined,
      update: mockPolicyUpdate,
      reset: mockPolicyReset,
      isResetting: () => false,
    }
  },
  useSaveAgentModelPolicy: () => mockSaveAgentModelPolicy,
}))

vi.mock("@/components/model-picker/ModelPicker", () => ({
  ModelPicker: (props: {
    value: { model: string; mode: string }
    onChange: (next: { model: string; mode: string }) => void
    variant?: string
  }) => (
    <div
      data-testid="unified-model-picker"
      data-model={props.value.model}
      data-variant={props.variant}
    >
      <button
        type="button"
        onClick={() =>
          props.onChange({ ...props.value, model: "anthropic/claude-sonnet-5" })
        }
      >
        pick sonnet
      </button>
      <button type="button" onClick={() => props.onChange({ ...props.value })}>
        pick same
      </button>
    </div>
  ),
}))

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
    editingSession: () => mockEditingSession,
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
  useRequestCompanyMCPConnectionAccess: () => ({
    isPending: false,
    mutateAsync: vi.fn(),
  }),
  useAgentTools: () => ({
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
    mockPolicyUpdate.mockReset()
    mockPolicyReset.mockReset()
    mockSaveAgentModelPolicy.mockReset()
    mockUseModelPolicy.mockReset()
    mockModelPolicyState.inherited = true
    mockEditingSession = null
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

    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    fireEvent.click(screen.getByRole("button", { name: /GitHub/i }))
    fireEvent.click(
      screen.getByRole("button", { name: /Disable Get File Contents/i })
    )
    fireEvent.click(screen.getByRole("button", { name: "Create Agent" }))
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

  describe("model policy", () => {
    it("starts a new agent from Main and leaves it inheriting when unchanged", async () => {
      mockCreateThread.mockResolvedValue({
        id: "thread-123",
        agentId: "agent-9",
      })
      render(() => <NewThreadModal />)

      expect(mockUseModelPolicy).toHaveBeenCalled()
      const boundAgentId = mockUseModelPolicy.mock.calls[0][0] as () => string
      expect(boundAgentId()).toBe("main")

      expect(screen.queryByTestId("unified-model-picker")).toBeNull()
      expect(screen.getByTestId("agent-model-summary")).toHaveTextContent(
        "gpt-5.6-luna"
      )
      fireEvent.click(screen.getByRole("button", { name: /^Model/ }))
      expect(
        screen.getByText("Starts from your main setup")
      ).toBeInTheDocument()
      const picker = screen.getByTestId("unified-model-picker")
      expect(picker).toHaveAttribute("data-variant", "compact")
      expect(picker).toHaveAttribute("data-model", "openai/gpt-5.6-luna")
      // A change that equals Main's policy is not an override.
      fireEvent.click(screen.getByRole("button", { name: "pick same" }))

      fireEvent.click(screen.getByRole("button", { name: "Create Agent" }))
      await Promise.resolve()
      await Promise.resolve()

      expect(mockCreateThread).toHaveBeenCalledOnce()
      expect(mockSaveAgentModelPolicy).not.toHaveBeenCalled()
      expect(mockPolicyUpdate).not.toHaveBeenCalled()
    })

    it("writes a changed policy for the new agent id after the create call returns", async () => {
      mockCreateThread.mockResolvedValue({
        id: "thread-123",
        agentId: "agent-9",
      })
      mockSaveAgentModelPolicy.mockResolvedValue({})
      render(() => <NewThreadModal />)

      fireEvent.click(screen.getByRole("button", { name: /^Model/ }))
      fireEvent.click(screen.getByRole("button", { name: "pick sonnet" }))
      expect(screen.getByTestId("unified-model-picker")).toHaveAttribute(
        "data-model",
        "anthropic/claude-sonnet-5"
      )
      expect(screen.getByTestId("agent-model-summary")).toHaveTextContent(
        "claude-sonnet-5"
      )

      fireEvent.click(screen.getByRole("button", { name: "Create Agent" }))
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()

      expect(mockCreateThread).toHaveBeenCalledOnce()
      expect(mockSaveAgentModelPolicy).toHaveBeenCalledOnce()
      expect(mockSaveAgentModelPolicy).toHaveBeenCalledWith(
        "agent-9",
        expect.objectContaining({ model: "anthropic/claude-sonnet-5" })
      )
      expect(mockCreateThread.mock.invocationCallOrder[0]).toBeLessThan(
        mockSaveAgentModelPolicy.mock.invocationCallOrder[0]
      )
      // Existing-agent PUT path is never used during creation.
      expect(mockPolicyUpdate).not.toHaveBeenCalled()
    })

    it("falls back to the thread id when a created session has no agent id", async () => {
      mockCreateThread.mockResolvedValue({ id: "thread-123" })
      mockSaveAgentModelPolicy.mockResolvedValue({})
      render(() => <NewThreadModal />)

      fireEvent.click(screen.getByRole("button", { name: /^Model/ }))
      fireEvent.click(screen.getByRole("button", { name: "pick sonnet" }))
      fireEvent.click(screen.getByRole("button", { name: "Create Agent" }))
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()

      expect(mockSaveAgentModelPolicy).toHaveBeenCalledWith(
        "thread-123",
        expect.objectContaining({ model: "anthropic/claude-sonnet-5" })
      )
    })

    it("binds an existing agent by agentId and PUTs changes before the final thread update", async () => {
      mockEditingSession = {
        id: "thread-1",
        agentId: "agent-1",
        title: "Research",
        metadata: {},
      }
      mockUpdateThread.mockResolvedValue({})
      render(() => <NewThreadModal />)

      const boundAgentId = mockUseModelPolicy.mock.calls[0][0] as () => string
      expect(boundAgentId()).toBe("agent-1")

      fireEvent.click(screen.getByRole("button", { name: /^Model/ }))
      expect(screen.getByText("Inherits main setup")).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: /Reset to main/ })).toBeNull()

      fireEvent.click(screen.getByRole("button", { name: "pick sonnet" }))
      expect(
        screen.getByText("Custom setup for this agent")
      ).toBeInTheDocument()

      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }))
      await Promise.resolve()
      await Promise.resolve()

      expect(mockPolicyUpdate).toHaveBeenCalledOnce()
      expect(mockPolicyUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ model: "anthropic/claude-sonnet-5" })
      )
      expect(mockUpdateThread).toHaveBeenCalledOnce()
      expect(mockUpdateThread).toHaveBeenCalledWith(
        "thread-1",
        expect.objectContaining({ allowedTools: [] })
      )
      // allowedTools-last invariant: the session write is still the final call.
      expect(mockPolicyUpdate.mock.invocationCallOrder[0]).toBeLessThan(
        mockUpdateThread.mock.invocationCallOrder[0]
      )
      expect(mockSaveAgentModelPolicy).not.toHaveBeenCalled()
    })

    it("leaves an existing agent's policy untouched when it was not changed", async () => {
      mockEditingSession = { id: "thread-1", title: "Research", metadata: {} }
      mockUpdateThread.mockResolvedValue({})
      render(() => <NewThreadModal />)

      // Sessions without an agentId are their own agent.
      const boundAgentId = mockUseModelPolicy.mock.calls[0][0] as () => string
      expect(boundAgentId()).toBe("thread-1")

      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }))
      await Promise.resolve()
      await Promise.resolve()

      expect(mockUpdateThread).toHaveBeenCalledOnce()
      expect(mockPolicyUpdate).not.toHaveBeenCalled()
    })

    it("offers Reset to main for an agent with its own override", () => {
      mockEditingSession = { id: "thread-1", agentId: "agent-1", metadata: {} }
      mockModelPolicyState.inherited = false
      render(() => <NewThreadModal />)

      fireEvent.click(screen.getByRole("button", { name: /^Model/ }))
      expect(
        screen.getByText("Custom setup for this agent")
      ).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: /Reset to main/ }))
      expect(mockPolicyReset).toHaveBeenCalledOnce()
    })
  })

  it("keeps individual tool controls behind a source disclosure", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))

    expect(
      screen.queryByRole("button", { name: /Disable Get File Contents/i })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("switch", { name: "GitHub tools" })).toBeChecked()

    fireEvent.click(screen.getByRole("button", { name: /GitHub/i }))

    expect(
      screen.getByRole("button", { name: /Disable Get File Contents/i })
    ).toBeInTheDocument()
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0)
  })

  it("organizes Ditto tools into capability disclosures", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    fireEvent.click(screen.getByRole("button", { name: /Ditto tools/i }))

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

    expect(
      screen.getByRole("button", { name: "Disable Browser Navigate" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Disable Fetch Memories" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch", { name: "Browser category" }))

    expect(
      screen.getByRole("button", { name: "Enable Browser Navigate" })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /^Memory/ }))

    expect(
      screen.queryByRole("button", { name: "Enable Browser Navigate" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Disable Fetch Memories" })
    ).toBeInTheDocument()
  })

  it("organizes connected apps into app and action controls", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    expect(
      screen.getByRole("switch", { name: "Connected apps tools" })
    ).toBeChecked()
    expect(screen.queryByText("Notion")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Connected apps/i }))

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

    fireEvent.click(screen.getByRole("button", { name: /Notion/ }))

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
    expect(
      screen.getByRole("button", { name: "Enable Create Page" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Disable Search Pages" })
    ).toBeInTheDocument()
  })

  it("re-enables an access level only for apps that are already on", () => {
    render(() => <NewThreadModal />)

    fireEvent.click(screen.getByRole("radio", { name: /Limited access/i }))
    fireEvent.click(screen.getByRole("button", { name: /Connected apps/i }))

    fireEvent.click(screen.getByRole("switch", { name: "Jira actions" }))
    expect(
      screen.getByRole("switch", { name: "Jira actions" })
    ).not.toBeChecked()

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Destructive connected app tools",
      })
    )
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
})

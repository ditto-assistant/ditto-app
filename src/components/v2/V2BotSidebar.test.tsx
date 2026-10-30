import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import V2BotSidebar from "./V2BotSidebar"
import { setSidebarDrill } from "./v2AgentPane"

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

const mocks = vi.hoisted(() => ({
  agents: (() => []) as () => ChatAgent[],
  pending: false,
  error: false,
  hasMore: false,
  counts: null as null | {
    providers: { provider: string; total: number; unread?: number }[]
  },
  laneOptions: [] as { agentId?: () => string; enabled?: () => boolean }[],
  laneRows: [] as Session[],
  sessions: [] as Session[],
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  openMainChat: vi.fn(),
  openNewChat: vi.fn(),
  register: vi.fn(),
  openModal: vi.fn(),
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
  updateAgent: vi.fn(async () => ({})),
  confirm: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => mocks.agents(),
    isPending: () => mocks.pending,
    isError: () => mocks.error,
    isFetching: () => false,
    hasNextPage: () => mocks.hasMore,
    fetchNextPage: mocks.fetchNextPage,
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => mocks.sessions,
    isThreadUnread: () => false,
    sidebarCounts: () => mocks.counts,
    registerThreadMetadata: mocks.register,
    setEditingSession: vi.fn(),
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
    openMainAgent: mocks.openMainAgent,
    openMainChat: mocks.openMainChat,
    openNewChat: mocks.openNewChat,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ mainSurface: () => "chat" }))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({ isThreadStreaming: () => false }),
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
    enabled?: () => boolean
  }) => {
    mocks.laneOptions.push(options)
    return {
      sessions: () => mocks.laneRows,
      isPending: () => false,
      isFetching: () => false,
      isError: () => false,
      hasNextPage: () => false,
      fetchNextPage: vi.fn(),
      isSearchPending: () => false,
      refetch: vi.fn(),
    }
  },
}))
vi.mock("./V2RemoteSessions", () => ({
  default: (props: { harness?: string }) => (
    <p>remote sessions for {props.harness}</p>
  ),
}))
vi.mock("./V2AgentRowMenu", () => ({
  default: (props: {
    agentName: string
    onShowHistory?: () => void
    onArchive?: () => void
  }) => (
    <>
      <button aria-label={`Ditto actions for ${props.agentName}`}>
        Actions
      </button>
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
    </>
  ),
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
vi.mock("./V2ThreadRowMenu", () => ({ default: () => null }))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))

describe("V2BotSidebar", () => {
  beforeEach(() => {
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
    mocks.pending = false
    mocks.error = false
    mocks.hasMore = false
    mocks.counts = null
    mocks.sessions = []
    mocks.laneOptions = []
    mocks.laneRows = []
    setSidebarDrill(null)
    localStorage.removeItem("ditto.v2.agentPane.collapsed")
    vi.clearAllMocks()
  })
  afterEach(cleanup)

  it("lists only Ditto agents, with Ditto as the primary card", () => {
    mocks.counts = { providers: [{ provider: "telegram", total: 12 }] }
    render(() => <V2BotSidebar />)
    expect(
      screen.getByRole("button", { name: /^Ditto Your main agent/ })
    ).toBeVisible()
    const agents = screen.getByRole("list", { name: "Agents" })
    expect(agents.textContent).toContain("Ops agent")
    expect(agents.textContent).toContain("Keeps the lights on")
    // Ditto Code, coding clients and messaging apps are in the launcher.
    for (const name of ["Ditto Code", "Claude Code", "Codex", "Telegram"])
      expect(document.body.textContent).not.toContain(name)
    expect(agents.textContent).not.toContain("Main Ditto")
  })

  it("loads no thread lane until an agent's history is opened", async () => {
    render(() => <V2BotSidebar />)
    expect(mocks.laneOptions).toHaveLength(0)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    expect(mocks.laneOptions).toHaveLength(1)
    expect(mocks.laneOptions[0]?.agentId?.()).toBe("ops")
    expect(mocks.laneOptions[0]?.enabled?.()).toBe(true)
    expect(
      screen.getByRole("button", { name: "Ditto actions for Ops agent" })
    ).toBeVisible()
  })

  it("opens an agent's main chat, registering it first, and Ditto's", () => {
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    expect(mocks.register).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ops-main" }),
      [expect.objectContaining({ id: "ops" })]
    )
    expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
  })

  it("opens Ditto on its empty Home screen without starting a thread", () => {
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ditto Your main/ }))
    // Main's one conversation, on the new-chat screen: not a New Thread draft
    // (openNewChat with an agent), not the old history view.
    expect(mocks.openMainChat).toHaveBeenCalledOnce()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    expect(mocks.openMainAgent).not.toHaveBeenCalled()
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
    render(() => <V2BotSidebar />)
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

  it("starts a thread with another agent only from that agent's +", () => {
    render(() => <V2BotSidebar />)
    fireEvent.click(
      screen.getByRole("button", { name: "New thread with Ops agent" })
    )
    expect(mocks.openNewChat).toHaveBeenCalledWith({
      agentId: "ops",
      agentName: "Ops agent",
    })
  })

  it("opens a thread from an agent's history and returns to the agents", async () => {
    mocks.laneRows = [thread("incident-7", { title: "Incident 7" })]
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Incident 7/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("incident-7")
    fireEvent.click(screen.getByRole("button", { name: "Back to agents" }))
    flush()
    expect(screen.getByRole("list", { name: "Agents" })).toBeVisible()
  })

  it("lists a coding client's live remote sessions when the launcher opens it", async () => {
    render(() => <V2BotSidebar />)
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
    render(() => <V2BotSidebar />)
    flush()
    expect(mocks.fetchNextPage).toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: /Load older/ })).toBeNull()
  })

  it("folds an agent's recent threads and remembers it", () => {
    mocks.sessions = [
      thread("ops-today", {
        agentId: "ops",
        lastActivityAt: new Date().toISOString(),
      }),
    ]
    render(() => <V2BotSidebar />)
    const toggle = screen.getByRole("button", {
      name: "Recent Ops agent chats",
    })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByRole("list", { name: "Recent Ops agent chats" })
    ).toBeVisible()
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByRole("list", { name: "Recent Ops agent chats" })
    ).toBeNull()
    cleanup()
    render(() => <V2BotSidebar />)
    expect(
      screen.queryByRole("list", { name: "Recent Ops agent chats" })
    ).toBeNull()
  })

  it("archives an agent after confirming, hides it at once and offers undo", async () => {
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Archive Ops agent" }))
    expect(mocks.updateAgent).not.toHaveBeenCalled()
    const config = mocks.confirm.mock.calls[0]![0] as {
      onConfirm: () => Promise<void>
    }
    await config.onConfirm()
    flush()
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

  it("creates an agent from the list heading", async () => {
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    expect(mocks.openModal).toHaveBeenCalledWith(10, undefined, "agent")
  })

  it("keeps settled rows through a refresh and offers retry on failure", async () => {
    const [agents, setAgents] = createSignal(mocks.agents())
    mocks.agents = agents
    render(() => <V2BotSidebar />)
    const row = screen.getByRole("button", { name: /^Ops agent Keeps/ })
    row.focus()
    setAgents(agents().map((value) => ({ ...value })))
    flush()
    expect(screen.getByRole("button", { name: /^Ops agent Keeps/ })).toBe(row)
    expect(row).toHaveFocus()
    cleanup()

    mocks.agents = () => []
    mocks.error = true
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetch).toHaveBeenCalled()
  })
})

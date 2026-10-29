import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import V2BotSidebar from "./V2BotSidebar"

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
  counts: null as null | {
    providers: { provider: string; total: number; unread?: number }[]
  },
  laneOptions: [] as { agentId?: () => string; enabled?: () => boolean }[],
  laneRows: [] as Session[],
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  openNewChat: vi.fn(),
  register: vi.fn(),
  openModal: vi.fn(),
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => mocks.agents(),
    isPending: () => mocks.pending,
    isError: () => mocks.error,
    isFetching: () => false,
    hasNextPage: () => false,
    fetchNextPage: mocks.fetchNextPage,
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sidebarCounts: () => mocks.counts,
    registerThreadMetadata: mocks.register,
    setEditingSession: vi.fn(),
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
    openMainAgent: mocks.openMainAgent,
    openNewChat: mocks.openNewChat,
  }),
}))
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
  default: (props: { agentName: string }) => (
    <button aria-label={`Ditto actions for ${props.agentName}`}>Actions</button>
  ),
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
      agent("telegram-bridge", { kind: "connector", name: "Telegram" }),
    ]
    mocks.pending = false
    mocks.error = false
    mocks.counts = null
    mocks.laneOptions = []
    mocks.laneRows = []
    vi.clearAllMocks()
  })
  afterEach(cleanup)

  it("lists bots from the directory with Main Ditto as the primary card", () => {
    render(() => <V2BotSidebar />)
    expect(screen.getByRole("button", { name: "Main Ditto" })).toBeVisible()
    const bots = screen.getByRole("list", { name: "Bots" })
    expect(bots.textContent).toContain("Ops agent")
    expect(bots.textContent).toContain("Keeps the lights on")
    // Ditto Code lives in Code; connector agents are apps, not bots.
    expect(bots.textContent).not.toContain("Ditto Code")
    expect(bots.textContent).not.toContain("Telegram")
    expect(bots.textContent).not.toContain("Main Ditto")
  })

  it("loads no thread lane until a bot is drilled into", async () => {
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

  it("opens a bot's main chat, registering it first", async () => {
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: /^Ops agent Keeps/ }))
    expect(mocks.register).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ops-main" }),
      [expect.objectContaining({ id: "ops" })]
    )
    expect(mocks.openThread).toHaveBeenCalledWith("ops-main")
    fireEvent.click(screen.getByRole("button", { name: "Main Ditto" }))
    expect(mocks.openMainAgent).toHaveBeenCalled()
  })

  it("opens a thread from the drill-in and returns to the bots", async () => {
    mocks.laneRows = [thread("incident-7", { title: "Incident 7" })]
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Ops agent chats" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Incident 7/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("incident-7")
    fireEvent.click(screen.getByRole("button", { name: "Back to bots" }))
    flush()
    expect(screen.getByRole("list", { name: "Bots" })).toBeVisible()
  })

  it("lists a coding client's live remote sessions in its drill-in", async () => {
    mocks.agents = () => [
      agent("claude", {
        kind: "mcp",
        name: "Claude Code",
        threadCount: 3,
        metadata: { mcpHarness: { id: "claude-code" } },
      }),
    ]
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "Claude Code chats" }))
    flush()
    expect(screen.getByText("remote sessions for claude-code")).toBeVisible()
  })

  it("shows messaging apps that have chats", () => {
    mocks.counts = {
      providers: [
        { provider: "telegram", total: 12, unread: 2 },
        { provider: "slack", total: 0 },
        { provider: "ditto", total: 40 },
      ],
    }
    render(() => <V2BotSidebar />)
    const apps = screen.getByRole("list", { name: "Messaging apps" })
    expect(apps.textContent).toContain("Telegram")
    expect(apps.textContent).toContain("12 chats")
    expect(apps.textContent).not.toContain("Slack")
  })

  it("creates a bot from the list header", async () => {
    render(() => <V2BotSidebar />)
    fireEvent.click(screen.getByRole("button", { name: "New bot" }))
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

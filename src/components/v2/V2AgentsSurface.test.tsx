import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import V2AgentsSurface from "./V2AgentsSurface"

const mocks = vi.hoisted(() => ({
  pending: false,
  error: false,
  dataReads: 0,
  cachedUid: "person-a",
  cachedKg: "graph-a",
  permissionStatus: undefined as number | undefined,
  agents: [] as unknown[],
  principal: { uid: "person-a" },
  kg: "graph-a" as string | undefined,
  refetch: vi.fn(),
  setEditingSession: vi.fn(),
  registerThreadMetadata: vi.fn(),
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  openModal: vi.fn(),
  fetchSession: vi.fn(),
  toastError: vi.fn(),
}))
const [modalOpen, setModalOpen] = createSignal(false)
const [queryTick, setQueryTick] = createSignal(0)
const updateQuery = () => setQueryTick((tick) => tick + 1)
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({
    getQueryCache: () => ({ subscribe: () => () => {} }),
    getQueryState: () => ({
      error: mocks.permissionStatus
        ? new Error(`HTTP ${mocks.permissionStatus}`)
        : null,
    }),
    getQueryData: (key: string[]) =>
      mocks.pending || key[1] !== mocks.cachedKg || key[2] !== mocks.cachedUid
        ? undefined
        : { agents: mocks.agents },
  }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isPending: false,
    isError: false,
    data: undefined,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      queryTick()
      return mocks.principal
    },
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => {
    queryTick()
    return mocks.kg
  },
}))
vi.mock("@/hooks/useChatAgents", () => ({
  CHAT_AGENTS_QUERY_KEY: "chatAgents",
  useChatAgents: () => ({
    get dataUpdatedAt() {
      return queryTick()
    },
    get isPending() {
      queryTick()
      return mocks.pending
    },
    get isError() {
      queryTick()
      return mocks.error
    },
    get data() {
      mocks.dataReads++
      if (mocks.pending) throw new Error("Pending data was read")
      return { agents: mocks.agents }
    },
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    setEditingSession: mocks.setEditingSession,
    registerThreadMetadata: mocks.registerThreadMetadata,
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
    openMainAgent: mocks.openMainAgent,
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 10 },
  useModal: () => ({
    getModalState: () => (modalOpen() ? {} : undefined),
    createOpenHandler:
      (...args: unknown[]) =>
      () => {
        mocks.openModal(...args)
        setModalOpen(true)
      },
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetchSession(...args),
}))
vi.mock("sonner-solid", () => ({
  toast: { error: (...args: unknown[]) => mocks.toastError(...args) },
}))
vi.mock("@/components/modals/Settings/AgentIntegrationsTabContent", () => ({
  default: () => <div>Real integration manager</div>,
}))
vi.mock("@/components/v2/V2NewAgentSheet", () => ({
  default: (props: { onCreated: () => void; onClose: () => void }) => (
    <div role="dialog" aria-label="New Ditto">
      <button
        onClick={() => {
          props.onCreated()
          props.onClose()
        }}
      >
        Finish creation
      </button>
    </div>
  ),
}))
const makeAgent = (id: string, kind = "chat") =>
  ChatAgentSchema.parse({
    id,
    name: `${id} agent`,
    kind,
    mainThreadId: `${id}-main`,
    threadCount: 3,
  })
const session = SessionSchema.parse({
  id: "research-main",
  type: "chat",
  title: "research agent",
  agentId: "research",
  threadKind: "main",
  status: "active",
  metadata: { thought_train_id: 17, allowed_tools: ["search_memory"] },
  createdAt: "2026-09-16T00:00:00Z",
  updatedAt: "2026-09-16T00:00:00Z",
})

beforeEach(() => {
  mocks.pending = false
  mocks.error = false
  mocks.dataReads = 0
  mocks.cachedUid = "person-a"
  mocks.cachedKg = "graph-a"
  mocks.permissionStatus = undefined
  mocks.principal = { uid: "person-a" }
  mocks.kg = "graph-a"
  mocks.agents = [makeAgent("research"), makeAgent("coding", "mcp")]
  setModalOpen(false)
  vi.clearAllMocks()
  mocks.fetchSession.mockResolvedValue(session)
})
afterEach(cleanup)

describe("V2AgentsSurface", () => {
  it("offers creation when the registry contains only inactive agents", () => {
    mocks.agents = [
      ChatAgentSchema.parse({
        id: "archived",
        name: "Archived agent",
        status: "archived",
      }),
    ]
    render(() => <V2AgentsSurface />)
    expect(
      screen.getByRole("heading", { name: "Create your first Ditto" })
    ).toBeVisible()
    expect(screen.queryByText("No agents match your search.")).toBeNull()
  })
  it("lists actual agents separately from connected agents", () => {
    render(() => <V2AgentsSurface />)
    expect(
      screen.getByRole("region", { name: "Your Dittos" })
    ).toHaveTextContent("research agent")
    expect(
      screen.getByRole("region", { name: "Connected agents" })
    ).toHaveTextContent("coding agent")
    expect(screen.queryByText("Real integration manager")).toBeNull()
  })
  it("filters assistants and connected agents without routing away", async () => {
    render(() => <V2AgentsSurface />)
    await fireEvent.click(screen.getByRole("button", { name: "My assistants" }))
    expect(screen.getByText("research agent")).toBeVisible()
    expect(screen.queryByText("coding agent")).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Connected agents" })
    )
    expect(screen.queryByText("research agent")).toBeNull()
    expect(screen.getByText("coding agent")).toBeVisible()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("filters the registry and distinguishes a search with no matches", async () => {
    render(() => <V2AgentsSurface />)
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Find an agent" }),
      { target: { value: "coding" } }
    )
    expect(screen.queryByText("research agent")).toBeNull()
    expect(screen.getByText("coding agent")).toBeVisible()
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Find an agent" }),
      { target: { value: "missing" } }
    )
    expect(screen.getByRole("status")).toHaveTextContent("No agents match")
  })
  it("groups connected agents by their real source and searches that source", async () => {
    mocks.agents = [
      makeAgent("research"),
      ChatAgentSchema.parse({
        id: "sales",
        name: "Sales",
        kind: "connector",
        metadata: { provider: "slack" },
      }),
      ChatAgentSchema.parse({
        id: "updates",
        name: "Updates",
        kind: "connector",
        metadata: { provider: "telegram" },
      }),
    ]
    render(() => <V2AgentsSurface />)
    expect(screen.getByRole("list", { name: "Slack" })).toHaveTextContent(
      "Sales"
    )
    expect(screen.getByRole("list", { name: "Telegram" })).toHaveTextContent(
      "Updates"
    )
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Find an agent" }),
      { target: { value: "slack" } }
    )
    expect(screen.getByText("Sales")).toBeVisible()
    expect(screen.queryByText("Updates")).toBeNull()
    expect(screen.queryByText("research agent")).toBeNull()
  })
  it("uses the app mark instead of the live-mode face for Ditto identities", () => {
    mocks.agents = [
      ChatAgentSchema.parse({ id: "main", name: "Main Ditto", kind: "main" }),
    ]
    const { container } = render(() => <V2AgentsSurface />)
    expect(
      container.querySelector('[data-v2-app-mark="sculptural-d"]')
    ).toBeInTheDocument()
    expect(container.querySelector(".v2-glyph")).not.toBeInTheDocument()
  })

  it("changes sort order without replacing keyed agent rows", async () => {
    mocks.agents = [
      ChatAgentSchema.parse({
        id: "b",
        name: "Beta",
        threadCount: 8,
        lastActivityAt: "2026-09-01",
      }),
      ChatAgentSchema.parse({
        id: "a",
        name: "Alpha",
        threadCount: 1,
        lastActivityAt: "2026-09-19",
      }),
      ChatAgentSchema.parse({ id: "m", name: "Main", kind: "main" }),
    ]
    const { container } = render(() => <V2AgentsSurface />)
    const order = () =>
      [...container.querySelectorAll(".v2-agent-directory-copy strong")].map(
        (node) => node.textContent
      )
    const activate = async (element: HTMLElement) => {
      await fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" })
      await fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" })
      await fireEvent.click(element)
    }
    const betaRow = screen.getByText("Beta").closest("li")
    expect(order()).toEqual(["Main", "Alpha", "Beta"])
    await activate(screen.getByRole("button", { name: "Sort agents" }))
    await activate(
      await screen.findByRole("menuitemradio", { name: "Most conversations" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    )
    expect(order()).toEqual(["Main", "Beta", "Alpha"])
    expect(screen.getByText("Beta").closest("li")).toBe(betaRow)
    await activate(screen.getByRole("button", { name: "Sort agents" }))
    await activate(
      await screen.findByRole("menuitemradio", { name: "Recently active" })
    )
    expect(order()).toEqual(["Main", "Alpha", "Beta"])
  })
  it("opens the registered main thread without manufacturing editable metadata", async () => {
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", {
        name: "Open conversations with research agent",
      })
    )
    expect(mocks.openThread).toHaveBeenCalledWith("research-main")
    expect(mocks.registerThreadMetadata).toHaveBeenCalledOnce()
    expect(mocks.setEditingSession).not.toHaveBeenCalled()
  })
  it("selects Main Ditto when the initial registry finishes loading", async () => {
    mocks.pending = true
    mocks.agents = []
    render(() => <V2AgentsSurface />)
    expect(
      screen.queryByRole("complementary", { name: "Agent details" })
    ).toBeNull()
    mocks.agents = [makeAgent("main", "main"), makeAgent("research")]
    mocks.pending = false
    updateQuery()
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "main agent" })).toBeVisible()
    )
    expect(
      screen.getByRole("button", { name: "View main agent details" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.getByRole("button", { name: "Configure main agent" })
    ).toBeEnabled()
    expect(mocks.openMainAgent).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Close agent details" })
    )
    updateQuery()
    expect(screen.queryByRole("heading", { name: "main agent" })).toBeNull()
  })
  it("selects a real agent for the detail panel without navigating", async () => {
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "View research agent details" })
    )
    expect(
      screen.getByRole("heading", { name: "research agent" })
    ).toBeVisible()
    expect(mocks.openThread).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open conversations" })
    )
    expect(mocks.openThread).toHaveBeenCalledWith("research-main")
    await fireEvent.click(
      screen.getByRole("button", { name: "Close agent details" })
    )
    expect(screen.queryByRole("heading", { name: "research agent" })).toBeNull()
  })
  it("clears the selected agent detail when the memory scope changes", async () => {
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "View research agent details" })
    )
    expect(
      screen.getByRole("heading", { name: "research agent" })
    ).toBeVisible()
    mocks.kg = "graph-b"
    updateQuery()
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "research agent" })
      ).toBeNull()
    )
  })
  it("loads complete metadata before opening the agent editor", async () => {
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Configure research agent" })
    )
    await waitFor(() => expect(mocks.openModal).toHaveBeenCalledOnce())
    expect(mocks.openModal).toHaveBeenCalledWith(10, undefined, "agent")
    expect(mocks.fetchSession.mock.calls[0][0]).toBe(
      "/api/v3/users/person-a/sessions/research-main?kg=graph-a"
    )
    expect(mocks.setEditingSession).toHaveBeenCalledWith(session)
    expect(mocks.setEditingSession.mock.calls[0][0].metadata).toEqual(
      session.metadata
    )
    setModalOpen(false)
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
  })
  it("does not open the editor with missing configuration after a failed fetch", async () => {
    mocks.fetchSession.mockRejectedValue(new Error("network"))
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Configure research agent" })
    )
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(mocks.setEditingSession).not.toHaveBeenCalled()
    expect(mocks.openModal).not.toHaveBeenCalled()
    expect(
      screen.getByRole("button", { name: "Configure research agent" })
    ).toBeEnabled()
  })
  it("uses the agent name while preserving its fully loaded configuration", async () => {
    mocks.fetchSession.mockResolvedValue({ ...session, title: "Main chat" })
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Configure research agent" })
    )
    await waitFor(() => expect(mocks.openModal).toHaveBeenCalledOnce())
    expect(mocks.setEditingSession).toHaveBeenCalledWith(session)
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(
      { ...session, title: "Main chat" },
      [mocks.agents[0]]
    )
  })
  it.each([
    { threadKind: "normal" },
    { agentId: "another-agent" },
    { id: "another-main-thread" },
  ])("rejects an unrelated configuration response: %o", async (overrides) => {
    mocks.fetchSession.mockResolvedValue({ ...session, ...overrides })
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Configure research agent" })
    )
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(mocks.setEditingSession).not.toHaveBeenCalled()
    expect(mocks.registerThreadMetadata).not.toHaveBeenCalled()
    expect(mocks.openModal).not.toHaveBeenCalled()
  })
  it("accepts the Main alias only when it resolves to this Space's canonical main", async () => {
    mocks.agents = [{ ...makeAgent("main", "main"), mainThreadId: "main" }]
    const canonical = {
      ...session,
      id: "main:graph-a",
      agentId: "main:graph-a",
      kgID: "graph-a",
    }
    mocks.fetchSession.mockResolvedValue(canonical)
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Configure main agent" })
    )
    await waitFor(() => expect(mocks.openModal).toHaveBeenCalledOnce())
    expect(mocks.setEditingSession).toHaveBeenCalledWith({
      ...canonical,
      title: "main agent",
    })
  })
  it.each(["main", "main:graph-a"])(
    "rejects a wrong-Space response for %s",
    async (id) => {
      mocks.agents = [{ ...makeAgent(id, "main"), mainThreadId: id }]
      mocks.fetchSession.mockResolvedValue({
        ...session,
        id: "main:graph-a",
        agentId: "main:graph-a",
        kgID: "graph-b",
      })
      render(() => <V2AgentsSurface />)
      await fireEvent.click(
        screen.getByRole("button", { name: `Configure ${id} agent` })
      )
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
      expect(mocks.setEditingSession).not.toHaveBeenCalled()
      expect(mocks.openModal).not.toHaveBeenCalled()
    }
  )
  it("discards editor results after the active memory changes", async () => {
    let resolve: (value: typeof session) => void = () => {}
    mocks.fetchSession.mockImplementation(
      () =>
        new Promise<typeof session>((done) => {
          resolve = done
        })
    )
    render(() => <V2AgentsSurface />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Configure research agent" })
    )
    mocks.kg = "graph-b"
    resolve(session)
    await Promise.resolve()
    expect(mocks.setEditingSession).not.toHaveBeenCalled()
    expect(mocks.openModal).not.toHaveBeenCalled()
  })
  it("uses the shared New Ditto sheet and refreshes after creation", async () => {
    render(() => <V2AgentsSurface />)
    await fireEvent.click(screen.getByRole("button", { name: "New Ditto" }))
    expect(
      screen.getByRole("dialog", { name: "New Ditto" })
    ).toBeInTheDocument()
    expect(mocks.openModal).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Finish creation" })
    )
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
    expect(
      screen.queryByRole("dialog", { name: "New Ditto" })
    ).not.toBeInTheDocument()
  })
  it("guards idle-pending registry reads and preserves the surrounding shell", () => {
    mocks.pending = true
    render(() => (
      <Suspense fallback={<div>Shell detached</div>}>
        <V2AgentsSurface />
      </Suspense>
    ))
    expect(screen.getByRole("status")).toHaveTextContent("Loading your agents")
    expect(mocks.dataReads).toBe(0)
    expect(screen.queryByText("Shell detached")).toBeNull()
  })
  it("retains rows and focused controls during an idle-pending reset in the same scope", async () => {
    render(() => <V2AgentsSurface />)
    const configure = screen.getByRole("button", {
      name: "Configure research agent",
    })
    configure.focus()
    mocks.pending = true
    updateQuery()
    expect(
      screen.getByRole("button", { name: "Configure research agent" })
    ).toBe(configure)
    expect(configure).toHaveFocus()
    expect(screen.queryByText("Loading your agents…")).toBeNull()
    mocks.agents = [makeAgent("research"), makeAgent("coding", "mcp")]
    mocks.pending = false
    updateQuery()
    expect(
      screen.getByRole("button", { name: "Configure research agent" })
    ).toBe(configure)
    expect(configure).toHaveFocus()
  })

  it.each(["graph", "account"])(
    "does not reuse retained rows across a %s change",
    (kind) => {
      render(() => <V2AgentsSurface />)
      expect(screen.getByText("research agent")).toBeVisible()
      // Leave the old observer's payload settled to exercise the re-key race.
      if (kind === "graph") mocks.kg = "graph-b"
      else mocks.principal = { uid: "person-b" }
      updateQuery()
      expect(screen.queryByText("research agent")).toBeNull()
      mocks.pending = true
      updateQuery()
      expect(screen.queryByText("coding agent")).toBeNull()
      mocks.cachedKg = mocks.kg!
      mocks.cachedUid = mocks.principal.uid
      mocks.agents = [makeAgent("new-scope")]
      mocks.pending = false
      updateQuery()
      expect(screen.getByText("new-scope agent")).toBeVisible()
      expect(screen.queryByText("research agent")).toBeNull()
    }
  )

  it.each([401, 403])(
    "clears retained agents immediately on permission status %s",
    (status) => {
      render(() => <V2AgentsSurface />)
      expect(screen.getByText("research agent")).toBeVisible()
      mocks.permissionStatus = status
      mocks.error = true
      updateQuery()
      expect(screen.queryByText("research agent")).toBeNull()
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Agents could not be loaded"
      )
    }
  )

  it("offers recovery for a failed empty registry without hiding the page controls", async () => {
    mocks.agents = []
    mocks.error = true
    render(() => <V2AgentsSurface />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Agents could not be loaded"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "New Ditto" })).toBeEnabled()
  })
  it("retains registry rows when a background request fails", () => {
    mocks.error = true
    render(() => <V2AgentsSurface />)
    expect(screen.getByText("research agent")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
  })
  it("keeps the real integration controls behind deliberate disclosure", async () => {
    const { container } = render(() => <V2AgentsSurface />)
    const details = container.querySelector("details")!
    details.open = true
    await fireEvent(details, new Event("toggle"))
    expect(await screen.findByText("Real integration manager")).toBeVisible()
  })
})

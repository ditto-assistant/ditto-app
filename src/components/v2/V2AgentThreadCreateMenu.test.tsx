import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type AccessibleKnowledgeGraph,
  AccessibleKnowledgeGraphSchema,
} from "@/api/accessibleKnowledgeGraphs"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"

const state = vi.hoisted(() => ({
  fetch: vi.fn(),
  openNewChat: vi.fn(),
  refreshSpaces: vi.fn(),
  revision: (): number => 0,
  uid: "user-a",
  alias: "main",
  kg: "" as string | undefined,
  pending: false,
  error: false,
  graphs: [] as AccessibleKnowledgeGraph[],
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (state.revision(), { uid: state.uid }) }),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => (state.revision(), state.alias),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => (state.revision(), state.kg),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    get isPending() {
      state.revision()
      return state.pending
    },
    get isError() {
      state.revision()
      return state.error
    },
    get dataUpdatedAt() {
      return state.revision()
    },
    get data() {
      if (state.pending) throw new Error("Pending data must not be read")
      return { knowledgeGraphs: state.graphs }
    },
    refetch: state.refreshSpaces,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sidebarAgents: () => [], sessions: () => [] }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openNewChat: state.openNewChat }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: () => string, ...args: unknown[]) =>
    state.fetch(url(), ...args),
}))

import V2AgentThreadCreateMenu from "./V2AgentThreadCreateMenu"

const space = (extra = {}) =>
  AccessibleKnowledgeGraphSchema.parse({
    alias: "main",
    kgID: "",
    isMain: true,
    mode: "personal",
    role: "owner",
    canRead: true,
    canWrite: true,
    ...extra,
  })
const page = (agents: object[] = [], cursor = "") =>
  ChatSidebarListSchema.parse({ agents, agentNextCursor: cursor })
const agent = (extra = {}) => ({
  id: "ops",
  name: "Operations",
  kgId: "",
  threadCount: 0,
  ...extra,
})
let client: QueryClient
let refresh: () => void
let removeGuard: (() => void) | undefined
beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [revision, setRevision] = createSignal(0)
  state.revision = revision
  refresh = () => setRevision((value) => value + 1)
  state.uid = "user-a"
  state.alias = "main"
  state.kg = ""
  state.pending = false
  state.error = false
  state.graphs = [space()]
  state.fetch.mockReset().mockResolvedValue(page([agent()]))
})
afterEach(() => {
  cleanup()
  client.clear()
  removeGuard?.()
  removeGuard = undefined
})
const mount = (onNavigate = vi.fn()) => {
  render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p>Shell replaced</p>}>
        <V2AgentThreadCreateMenu onNavigate={onNavigate} />
      </Suspense>
    </QueryClientProvider>
  ))
  return onNavigate
}
const open = async () => {
  fireEvent.click(screen.getByRole("button", { name: "New thread" }))
  return screen.findByRole("searchbox", { name: "Search agents" })
}
const pick = (name = "Operations") =>
  screen.findByRole("button", { name: `Start a new thread with ${name}` })

describe("V2AgentThreadCreateMenu", () => {
  it("loads only when opened and keeps Main available on an empty account", async () => {
    state.fetch.mockResolvedValue(page())
    const onNavigate = mount()
    expect(state.fetch).not.toHaveBeenCalled()
    await open()
    await waitFor(() => expect(state.fetch).toHaveBeenCalledOnce())
    expect(screen.getByText("Choose an agent in Personal Space.")).toBeTruthy()
    expect(state.openNewChat).not.toHaveBeenCalled()
    fireEvent.click(await pick("Main Ditto"))
    expect(state.openNewChat).toHaveBeenCalledExactlyOnceWith({
      agentId: "main",
      agentName: "Main Ditto",
    })
    expect(onNavigate).toHaveBeenCalledOnce()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(state.fetch.mock.calls.every(([, , options]) => !options)).toBe(true)
  })

  it.each([0, 5])(
    "starts an explicit thread for an agent with %i existing threads",
    async (threadCount) => {
      state.fetch.mockResolvedValue(page([agent({ threadCount })]))
      mount()
      await open()
      fireEvent.click(await pick())
      expect(state.openNewChat).toHaveBeenCalledExactlyOnceWith({
        agentId: "ops",
        agentName: "Operations",
      })
    }
  )

  it("uses canonical Space Main and excludes archived or foreign-Space agents", async () => {
    state.alias = "team/research"
    state.kg = "kg-team"
    state.graphs = [
      space({
        alias: state.alias,
        kgID: state.kg,
        isMain: false,
        name: "Team Research",
      }),
    ]
    state.fetch.mockResolvedValue(
      page([
        agent({
          id: "main:kg-team",
          mainThreadId: "main:kg-team",
          kgId: "kg-team",
          name: "Research lead",
        }),
        agent({ id: "foreign", name: "Foreign", kgId: "other" }),
        agent({ id: "archived", name: "Archived", status: "archived" }),
      ])
    )
    mount()
    await open()
    const canonicalMain = await pick("Research lead")
    expect(screen.queryByText("Foreign")).toBeNull()
    expect(screen.queryByText("Archived")).toBeNull()
    fireEvent.click(canonicalMain)
    expect(state.openNewChat).toHaveBeenCalledExactlyOnceWith({
      agentId: "main:kg-team",
      agentName: "Research lead",
    })
    expect(
      new URL(state.fetch.mock.calls[0][0], "https://test").searchParams.get(
        "kg"
      )
    ).toBe("kg-team")
  })

  it("pages the full agent directory and searches beyond loaded results", async () => {
    state.fetch.mockResolvedValueOnce(page([agent()], "next"))
    mount()
    const input = await open()
    await pick()
    state.fetch.mockResolvedValueOnce(
      page([agent({ id: "later", name: "Later" })])
    )
    fireEvent.click(screen.getByRole("button", { name: "Load more agents" }))
    await pick("Later")
    expect(state.fetch.mock.lastCall?.[0]).toContain("agentCursor=next")
    state.fetch.mockResolvedValueOnce(
      page([agent({ id: "older", name: "Older agent" })])
    )
    fireEvent.input(input, { target: { value: "Older agent" } })
    await pick("Older agent")
    expect(state.fetch.mock.lastCall?.[0]).toContain("q=Older+agent")
    expect(screen.queryByText("Operations")).toBeNull()
    expect(state.openNewChat).not.toHaveBeenCalled()
  })

  it("excludes provider conversations and Code while paging to native and external agents", async () => {
    state.fetch.mockResolvedValueOnce(
      page(
        [
          agent({ id: "telegram", kind: "connector", name: "Ditto Board" }),
          agent({ id: "slack", kind: "connector", name: "Slack" }),
          agent({
            id: "code",
            kind: "inference_endpoint",
            name: "Ditto Code",
            metadata: { inference: { systemKind: "ditto-code" } },
          }),
        ],
        "native-agents"
      )
    )
    mount()
    await open()
    const more = await screen.findByRole("button", { name: "Load more agents" })
    expect(screen.queryByText("Ditto Board")).toBeNull()
    expect(screen.queryByText("Slack")).toBeNull()
    expect(screen.queryByText("Ditto Code")).toBeNull()
    state.fetch.mockResolvedValueOnce(
      page([
        agent(),
        agent({ id: "mcp", kind: "mcp", name: "Research MCP" }),
        agent({
          id: "endpoint",
          kind: "inference_endpoint",
          name: "Research endpoint",
        }),
        agent({
          id: "account",
          kind: "agent_account",
          name: "Research account",
        }),
      ])
    )
    fireEvent.click(more)
    await pick()
    await pick("Research MCP")
    await pick("Research endpoint")
    fireEvent.click(await pick("Research account"))
    expect(state.openNewChat).toHaveBeenCalledExactlyOnceWith({
      agentId: "account",
      agentName: "Research account",
    })
  })

  it("retains search and focus through same-Space directory refresh and reset", async () => {
    mount()
    const input = (await open()) as HTMLInputElement
    await pick()
    fireEvent.input(input, { target: { value: "Operations" } })
    await waitFor(() =>
      expect(state.fetch.mock.lastCall?.[0]).toContain("q=Operations")
    )
    await waitFor(() =>
      expect(
        client.getQueryState([
          "sessions",
          "",
          "user-a",
          "agent-directory",
          "Operations",
        ])?.status
      ).toBe("success")
    )
    await waitFor(() => expect(document.activeElement).toBe(input))
    state.graphs = [space()]
    refresh()
    state.pending = true
    refresh()
    expect(screen.queryByText("Shell replaced")).toBeNull()
    expect(screen.getByRole("searchbox")).toBe(input)
    expect(input.value).toBe("Operations")
    expect(document.activeElement).toBe(input)
    state.pending = false
    refresh()
    await pick()
    let finish!: (value: ReturnType<typeof page>) => void
    state.fetch.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve))
    )
    const resetting = client.resetQueries({
      queryKey: ["sessions", "", "user-a", "agent-directory", "Operations"],
    })
    await waitFor(() => expect(finish).toBeTypeOf("function"))
    expect(await pick()).toBeTruthy()
    expect(document.activeElement).toBe(input)
    expect(screen.queryByText("Shell replaced")).toBeNull()
    finish(page())
    await resetting
    await screen.findByText("No matching agents. Try another name.")
    expect(screen.queryByText("Operations")).toBeNull()
  })

  it("shows errors with retry and never fabricates a named agent", async () => {
    state.fetch.mockRejectedValueOnce(new Error("Offline"))
    mount()
    await open()
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    await pick()
    expect(state.openNewChat).not.toHaveBeenCalled()
  })

  it.each(["account", "Space"])("closes on a %s change", async (identity) => {
    mount()
    await open()
    const stale = await pick()
    if (identity === "account") state.uid = "user-b"
    else {
      state.alias = "other"
      state.kg = "kg-other"
    }
    refresh()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(stale)
    expect(state.openNewChat).not.toHaveBeenCalled()
  })

  it("does not invent Main while the Space is unresolved and explains read-only access", async () => {
    state.pending = true
    state.kg = undefined
    mount()
    await open()
    expect(screen.queryByText("Main Ditto")).toBeNull()
    expect(state.fetch).not.toHaveBeenCalled()
    state.pending = false
    state.kg = ""
    state.graphs = [space({ canWrite: false, role: "viewer" })]
    refresh()
    expect(await pick()).toBeDisabled()
    expect(
      screen.getByText(
        "This Space is read only. New threads require edit access."
      )
    ).toBeTruthy()
    fireEvent.click(await pick())
    expect(state.openNewChat).not.toHaveBeenCalled()
  })

  it.each(["allow", "deny", "revoke"])(
    "keeps navigation and closing inside the draft guard (%s)",
    async (outcome) => {
      let finish!: (allowed: boolean) => void
      removeGuard = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => new Promise((resolve) => (finish = resolve)),
      })
      const onNavigate = mount()
      await open()
      fireEvent.click(await pick())
      expect(state.openNewChat).not.toHaveBeenCalled()
      expect(onNavigate).not.toHaveBeenCalled()
      expect(screen.getByRole("dialog")).toBeTruthy()
      if (outcome === "revoke") {
        state.graphs = []
        refresh()
      }
      finish(outcome !== "deny")
      await Promise.resolve()
      await Promise.resolve()
      if (outcome === "allow") {
        expect(state.openNewChat).toHaveBeenCalledOnce()
        expect(onNavigate).toHaveBeenCalledOnce()
      } else {
        expect(state.openNewChat).not.toHaveBeenCalled()
        expect(onNavigate).not.toHaveBeenCalled()
        expect(screen.getByRole("dialog")).toBeTruthy()
      }
    }
  )

  it("focuses search on entry and returns focus to the trigger on Escape", async () => {
    mount()
    const trigger = screen.getByRole("button", { name: "New thread" })
    const input = await open()
    await waitFor(() => expect(document.activeElement).toBe(input))
    fireEvent.keyDown(input, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(state.openNewChat).not.toHaveBeenCalled()
  })
})

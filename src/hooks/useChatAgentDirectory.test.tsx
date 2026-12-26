import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearAgentDirectoryUnread,
  useChatAgentDirectory,
} from "./useChatAgentDirectory"
import { useAppScopedThreads } from "./useAppScopedThreads"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import {
  clearAgentsHomeSnapshot,
  clearAllAgentsHomeSnapshots,
  readAgentsHomeSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "@/lib/agentsHomeSnapshot"

const mocks = vi.hoisted(() => ({
  kg: (() => "") as () => string,
  user: (() => ({ uid: "user" })) as () => { uid: string } | null,
  activeAuthUser: { uid: "user" } as { uid: string } | null,
  isLoading: (() => false) as () => boolean,
  activeAccountID: (() => "default") as () => string,
  accountSessions: (() => []) as () => Array<{ id: string; uid: string }>,
  fetch: vi.fn(),
}))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: mocks.activeAuthUser }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.user(),
    isLoading: () => mocks.isLoading(),
    activeAccountID: () => mocks.activeAccountID(),
    accountSessions: () => mocks.accountSessions(),
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg(),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (
    url: () => string,
    _schema: unknown,
    options: unknown
  ) => mocks.fetch(url(), options),
}))

const page = (id: string, cursor = "") =>
  ChatSidebarListSchema.parse({
    agents: id ? [{ id, name: id, mainThreadId: id, threadCount: 1 }] : [],
    agentNextCursor: cursor,
    items: id
      ? [
          {
            id,
            agentId: "owner",
            title: id,
            createdAt: "2026-09-16T10:00:00Z",
            updatedAt: "2026-09-16T10:00:00Z",
          },
        ]
      : [],
  })
let client: QueryClient
beforeEach(() => {
  localStorage.clear()
  clearAllAgentsHomeSnapshots()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mocks.kg = () => ""
  mocks.user = () => ({ uid: "user" })
  mocks.activeAuthUser = { uid: "user" }
  mocks.isLoading = () => false
  mocks.activeAccountID = () => "default"
  mocks.accountSessions = () => []
  mocks.fetch.mockReset().mockResolvedValue(page("first", "next"))
})
afterEach(() => {
  cleanup()
  client.clear()
})

describe("agent directory and owned chats", () => {
  it.each(["refresh", "continuation"])(
    "retries a failed history %s at the correct cursor",
    async (failure) => {
      const more = failure === "continuation"
      const first = page("first")
      if (more) first.nextCursor = "next"
      mocks.fetch.mockResolvedValueOnce(first)
      let lane!: ReturnType<typeof useAppScopedThreads>
      const Harness = () => {
        lane = useAppScopedThreads({
          provider: () => "",
          agentId: () => "owner",
          search: () => "",
        })
        return (
          <span>
            {lane
              .sessions()
              .map((chat) => chat.title)
              .join(",")}
          </span>
        )
      }
      render(() => (
        <QueryClientProvider client={client}>
          <Harness />
        </QueryClientProvider>
      ))
      await screen.findByText("first")
      mocks.fetch.mockRejectedValueOnce(new Error("offline"))
      if (more) await lane.fetchNextPage()
      else await lane.refetch()
      await waitFor(() => expect(lane.isError()).toBe(true))
      expect(screen.getByText("first")).toBeInTheDocument()
      expect(mocks.fetch).toHaveBeenCalledTimes(2)
      mocks.fetch.mockResolvedValueOnce(page("fresh"))
      await lane.fetchNextPage()
      expect(mocks.fetch).toHaveBeenCalledTimes(3)
      expect(mocks.fetch.mock.calls[2][0]).toBe(mocks.fetch.mock.calls[1][0])
      await screen.findByText(more ? "first,fresh" : "fresh")
      expect(lane.isError()).toBe(false)
    }
  )

  it("includes pinned chats and pages their independent cursor after recents are exhausted", async () => {
    const first = page("recent")
    first.pinned = {
      ...first.pinned,
      items: page("pinned-one").items,
      nextCursor: "more-pinned",
      hasMore: true,
    }
    mocks.fetch.mockResolvedValueOnce(first)
    let lane!: ReturnType<typeof useAppScopedThreads>
    const Harness = () => {
      lane = useAppScopedThreads({
        provider: () => "",
        agentId: () => "owner",
        search: () => "",
      })
      return (
        <span>
          {lane
            .sessions()
            .map((chat) => chat.title)
            .join(",")}
        </span>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    await screen.findByText("pinned-one,recent")
    expect(mocks.fetch.mock.calls[0][1]).toEqual({ expectedUserID: "user" })
    const second = page("recent")
    second.pinned = {
      ...second.pinned,
      items: page("pinned-two").items,
      nextCursor: "",
      hasMore: false,
    }
    mocks.fetch.mockResolvedValueOnce(second)
    await lane.fetchNextPage()
    expect(
      new URL(
        mocks.fetch.mock.lastCall?.[0],
        "https://example.test"
      ).searchParams.get("pinnedCursor")
    ).toBe("more-pinned")
    expect(screen.getByText("pinned-one,recent,pinned-two")).toBeInTheDocument()
    expect(lane.hasNextPage()).toBe(false)
  })
  it("pages agent identities independently and searches beyond the loaded page", async () => {
    const [enabled, setEnabled] = createSignal(false)
    const [search, setSearch] = createSignal("")
    let lane!: ReturnType<typeof useChatAgentDirectory>
    const Harness = () => {
      lane = useChatAgentDirectory(enabled, search)
      return (
        <span>
          {lane
            .agents()
            .map((agent) => agent.name)
            .join(",")}
        </span>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    expect(mocks.fetch).not.toHaveBeenCalled()
    setEnabled(true)
    await screen.findByText("first")
    expect(mocks.fetch.mock.calls[0][0]).toContain("view=agents")
    expect(mocks.fetch.mock.calls[0][0]).toContain("excludeConnectors=1")
    expect(mocks.fetch.mock.calls[0][0]).not.toContain("provider=")
    expect(mocks.fetch.mock.calls[0][0]).toContain("agentLimit=50")
    expect(mocks.fetch.mock.calls[0][1]).toEqual({ expectedUserID: "user" })
    mocks.fetch.mockResolvedValueOnce(page("older"))
    await lane.fetchNextPage()
    expect(mocks.fetch.mock.calls[1][0]).toContain("excludeConnectors=1")
    expect(mocks.fetch.mock.calls[1][0]).not.toContain("provider=")
    expect(mocks.fetch.mock.calls[1][0]).toContain("agentCursor=next")
    // Continuation pages ask for the backend's cap: one round trip per 100
    // agents, not 50.
    expect(mocks.fetch.mock.calls[1][0]).toContain("agentLimit=500")
    expect(screen.getByText("first,older")).toBeInTheDocument()
    mocks.fetch.mockResolvedValueOnce(page("Claude Code"))
    setSearch("Claude Code")
    await screen.findByText("Claude Code")
    expect(mocks.fetch.mock.lastCall?.[0]).toContain("excludeConnectors=1")
    expect(mocks.fetch.mock.lastCall?.[0]).not.toContain("provider=")
    expect(mocks.fetch.mock.lastCall?.[0]).toContain("q=Claude+Code")
    expect(screen.queryByText("first,older")).not.toBeInTheDocument()
  })

  it("retries a failed directory page from the same cursor and keeps loaded rows", async () => {
    let lane!: ReturnType<typeof useChatAgentDirectory>
    const Harness = () => {
      lane = useChatAgentDirectory(
        () => true,
        () => ""
      )
      return (
        <span>
          {lane
            .agents()
            .map((agent) => agent.name)
            .join(",")}
        </span>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    await screen.findByText("first")
    mocks.fetch.mockRejectedValueOnce(new Error("offline"))
    await lane.fetchNextPage()
    await waitFor(() => expect(lane.isError()).toBe(true))
    expect(screen.getByText("first")).toBeInTheDocument()
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    mocks.fetch.mockResolvedValueOnce(page("older"))
    await lane.retry()
    expect(mocks.fetch).toHaveBeenCalledTimes(3)
    expect(mocks.fetch.mock.calls[2][0]).toBe(mocks.fetch.mock.calls[1][0])
    expect(mocks.fetch.mock.calls[2][0]).toContain("agentCursor=next")
    await screen.findByText("first,older")
    expect(lane.isError()).toBe(false)
  })

  it("retains directory rows through reset, adopts empty, and clears on a Space change without suspending", async () => {
    const [kg, setKg] = createSignal("")
    mocks.kg = kg
    const Harness = () => {
      const lane = useChatAgentDirectory(
        () => true,
        () => ""
      )
      return (
        <span>
          {lane
            .agents()
            .map((agent) => agent.name)
            .join(",") || "Empty"}
        </span>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback="Suspended">
          <Harness />
        </Loading>
      </QueryClientProvider>
    ))
    await screen.findByText("first")
    let resolve!: (result: ReturnType<typeof page>) => void
    mocks.fetch.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const resetting = client.resetQueries({
      queryKey: ["sessions", "", "user", "agent-directory"],
    })
    await waitFor(() => expect(resolve).toBeTypeOf("function"))
    expect(screen.getByText("first")).toBeInTheDocument()
    expect(screen.queryByText("Suspended")).not.toBeInTheDocument()
    resolve(page(""))
    await resetting
    await screen.findByText("Empty")
    mocks.fetch.mockResolvedValueOnce(page("private"))
    setKg("private-space")
    await screen.findByText("private")
    mocks.fetch.mockImplementationOnce(() => new Promise(() => {}))
    setKg("different-space")
    flush()
    expect(screen.queryByText("private")).not.toBeInTheDocument()
  })

  it("re-derives its agents on new data only, not on every fetch-status change or other query (DITTO-2539)", async () => {
    let derived = 0
    const Harness = () => {
      const lane = useChatAgentDirectory(
        () => true,
        () => ""
      )
      return (
        <span>
          {(() => {
            derived += 1
            return lane
              .agents()
              .map((agent) => agent.name)
              .join(",")
          })()}
        </span>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback="Suspended">
          <Harness />
        </Loading>
      </QueryClientProvider>
    ))
    await screen.findByText("first")
    flush()
    const settled = derived

    // Another query's whole lifecycle changes nothing here.
    await client.fetchQuery({
      queryKey: ["sessions", "", "user", "recent", ""],
      queryFn: () => Promise.resolve({ rows: [] }),
    })
    flush()
    expect(derived).toBe(settled)

    // A refetch moves through invalidate and fetch before success; only the
    // success can change what the list shows.
    mocks.fetch.mockResolvedValueOnce(page("second", "next"))
    await client.invalidateQueries({
      queryKey: ["sessions", "", "user", "agent-directory"],
    })
    await screen.findByText("second")
    flush()
    expect(derived - settled).toBe(1)
  })

  it("uses exact owning agent and Space before pagination and retains chats through a scoped reset", async () => {
    mocks.kg = () => "work-space"
    const [agentId, setAgentId] = createSignal("owner")
    const Harness = () => {
      const lane = useAppScopedThreads({
        provider: () => "",
        agentId,
        search: () => "",
      })
      return (
        <span>
          {lane
            .sessions()
            .map((chat) => chat.title)
            .join(",") || "Empty"}
        </span>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback="Suspended">
          <Harness />
        </Loading>
      </QueryClientProvider>
    ))
    await screen.findByText("first")
    const url = new URL(mocks.fetch.mock.calls[0][0], "https://example.test")
    expect(url.searchParams.get("agentId")).toBe("owner")
    expect(url.searchParams.get("kg")).toBe("work-space")
    let resolve!: (result: ReturnType<typeof page>) => void
    mocks.fetch.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const resetting = client.resetQueries({
      queryKey: ["sessions", "work-space", "user", "app-scoped", "agent:owner"],
    })
    await waitFor(() => expect(resolve).toBeTypeOf("function"))
    expect(screen.getByText("first")).toBeInTheDocument()
    expect(screen.queryByText("Suspended")).not.toBeInTheDocument()
    resolve(page(""))
    await resetting
    await screen.findByText("Empty")
    mocks.fetch.mockResolvedValueOnce(page("second"))
    setAgentId("Agent:Case")
    await screen.findByText("second")
    expect(
      new URL(
        mocks.fetch.mock.lastCall?.[0],
        "https://example.test"
      ).searchParams.get("agentId")
    ).toBe("Agent:Case")
  })

  it("renders the locally persisted agents snapshot immediately while auth and network settle, then refreshes from backend", async () => {
    writeAgentsHomeDirectorySnapshot("user", "", page("CachedRomanee"))
    const [currentUser, setCurrentUser] = createSignal<{ uid: string } | null>(
      null
    )
    const [authLoading, setAuthLoading] = createSignal(true)
    mocks.user = currentUser
    mocks.isLoading = authLoading
    mocks.accountSessions = () => [{ id: "default", uid: "user" }]

    let resolveNetwork!: (result: ReturnType<typeof page>) => void
    mocks.fetch.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolveNetwork = done
        })
    )

    const Harness = () => {
      const lane = useChatAgentDirectory(
        () => true,
        () => ""
      )
      return (
        <span>
          {lane
            .agents()
            .map((agent) => agent.name)
            .join(",") || "Empty"}
        </span>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))

    // Frame 0 while Firebase auth is still restoring: cached agents paint immediately.
    expect(screen.getByText("CachedRomanee")).toBeInTheDocument()
    expect(mocks.fetch).not.toHaveBeenCalled()

    // Auth finishes -> network fetch starts, cached agents remain visible until fresh response lands.
    setCurrentUser({ uid: "user" })
    setAuthLoading(false)
    flush()
    await waitFor(() => expect(resolveNetwork).toBeTypeOf("function"))
    expect(screen.getByText("CachedRomanee")).toBeInTheDocument()

    // Fresh backend response arrives -> replaces snapshot seamlessly.
    resolveNetwork(page("FreshAgent"))
    await screen.findByText("FreshAgent")
  })

  it("does not recreate a cleared home snapshot when an in-flight first-page fetch resolves after sign-out", async () => {
    mocks.activeAuthUser = { uid: "user" }
    let resolveNetwork!: (result: ReturnType<typeof page>) => void
    mocks.fetch.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolveNetwork = done
        })
    )

    const Harness = () => {
      const lane = useChatAgentDirectory(
        () => true,
        () => ""
      )
      return <span>{lane.agents().length}</span>
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))

    await waitFor(() => expect(resolveNetwork).toBeTypeOf("function"))

    // Simulate sign-out clearing snapshots while the fetch is still in flight
    // (even if activeAuthUser has not flipped yet).
    clearAgentsHomeSnapshot("user")
    resolveNetwork(page("StaleAgent"))
    await screen.findByText("1")

    expect(readAgentsHomeSnapshot("user", "")).toBeNull()
  })

  it("picks up Personal Space directory data hydrated directly into the query cache", async () => {
    const Harness = () => {
      const lane = useChatAgentDirectory(
        () => false,
        () => ""
      )
      return (
        <span>
          {lane
            .agents()
            .map((agent) => agent.name)
            .join(",") || "Empty"}
        </span>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    expect(screen.getByText("Empty")).toBeInTheDocument()

    client.setQueryData(["sessions", "", "user", "agent-directory", ""], {
      pages: [page("HydratedAgent")],
      pageParams: [""],
    })
    flush()
    await screen.findByText("HydratedAgent")
  })

  it("preserves inference_endpoint Router agents and page-1 firstPartyApps in the Personal Space directory request", async () => {
    mocks.fetch.mockResolvedValueOnce(
      ChatSidebarListSchema.parse({
        agents: [
          {
            id: "personal-writer",
            kind: "chat",
            name: "Writing Partner",
            mainThreadId: "personal-writer-main",
            threadCount: 1,
          },
          {
            id: "external:inference-sim-ep",
            kind: "inference_endpoint",
            name: "inference:laptop",
            provider: "inference",
            mainThreadId: "external:inference-sim-ep",
            metadata: {
              inference: { endpointId: "ep-1", slug: "laptop" },
            },
            threadCount: 2,
          },
        ],
        firstPartyApps: [
          {
            id: "ai-claude",
            kind: "chat",
            name: "Claude",
            mainThreadId: "ai-claude-main",
            metadata: {
              mcpAutoCreated: true,
              sidebarApp: {
                placement: "apps",
                category: "ai",
                slug: "claude",
                displayName: "Claude",
                logoKey: "claude",
              },
            },
            threadCount: 1,
          },
        ],
        agentNextCursor: "",
      })
    )

    const Harness = () => {
      const lane = useChatAgentDirectory(
        () => true,
        () => ""
      )
      return (
        <div>
          <span data-testid="agents">
            {lane
              .agents()
              .map((agent) => `${agent.id}:${agent.kind}`)
              .join(",")}
          </span>
          <span data-testid="apps">
            {lane
              .firstPartyApps()
              .map((app) => app.id)
              .join(",")}
          </span>
        </div>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("agents").textContent).toContain(
        "external:inference-sim-ep:inference_endpoint"
      )
    )
    expect(screen.getByTestId("agents").textContent).toContain(
      "personal-writer:chat"
    )
    expect(screen.getByTestId("apps").textContent).toBe("ai-claude")
    const requestedUrl = String(mocks.fetch.mock.calls[0]?.[0] ?? "")
    expect(requestedUrl).toContain("view=agents")
    expect(requestedUrl).toContain("excludeConnectors=1")
    expect(requestedUrl).not.toContain("provider=")
  })
})

describe("clearAgentDirectoryUnread", () => {
  // Mark all read on Main also acknowledges its waiting approval cards, so
  // the "Needs you" badge clears with the unread counts instead of waiting
  // for the next directory fetch. Other agents keep theirs.
  it("clears approval-card unread state along with unread counts for the marked agent", () => {
    const client = new QueryClient()
    const key = ["sessions", "", "user", "agent-directory"]
    const agent = (id: string, extra: Record<string, unknown>) => ({
      id,
      kind: id === "main" ? "main" : "chat",
      name: id,
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      metadata: {},
      connections: [],
      ...extra,
    })
    client.setQueryData(key, {
      pageParams: [undefined],
      pages: [
        {
          agents: [
            agent("main", {
              unreadChats: 0,
              unreadMessages: 0,
              pendingApprovals: 8,
            }),
            agent("helper", {
              unreadChats: 0,
              unreadMessages: 0,
              pendingApprovals: 2,
            }),
          ],
        },
      ],
    })

    clearAgentDirectoryUnread(
      client,
      { kgID: "", uid: "user" },
      { agentId: "main" }
    )

    const pages = (
      client.getQueryData(key) as {
        pages: { agents: { id: string; pendingApprovals?: number }[] }[]
      }
    ).pages
    const byId = new Map(pages[0].agents.map((a) => [a.id, a]))
    expect(byId.get("main")?.pendingApprovals).toBe(0)
    expect(byId.get("helper")?.pendingApprovals).toBe(2)
  })

  // In a Space the Main row's id is `main:<kgID>`, while Mark all read asks
  // for agent "main" (the id the backend scopes by).
  it("clears a Space Main row marked read as agent main", () => {
    const client = new QueryClient()
    const kg = "app_1_user"
    const key = ["sessions", kg, "user", "agent-directory"]
    const agent = (id: string, kind: string, pendingApprovals: number) => ({
      id,
      kind,
      name: id,
      kgId: kg,
      status: "active",
      pinned: false,
      threadCount: 1,
      metadata: {},
      connections: [],
      unreadChats: 0,
      unreadMessages: 0,
      pendingApprovals,
    })
    client.setQueryData(key, {
      pageParams: [undefined],
      pages: [
        {
          agents: [agent(`main:${kg}`, "main", 8), agent("helper", "chat", 2)],
        },
      ],
    })

    clearAgentDirectoryUnread(
      client,
      { kgID: kg, uid: "user" },
      { agentId: "main" }
    )

    const pages = (
      client.getQueryData(key) as {
        pages: { agents: { id: string; pendingApprovals?: number }[] }[]
      }
    ).pages
    const byId = new Map(pages[0].agents.map((a) => [a.id, a]))
    expect(byId.get(`main:${kg}`)?.pendingApprovals).toBe(0)
    expect(byId.get("helper")?.pendingApprovals).toBe(2)
  })
})

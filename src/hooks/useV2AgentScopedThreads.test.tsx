import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import {
  mergeV2AgentSessions,
  useV2AgentScopedThreads,
  V2_AGENT_THREADS_LIMIT,
} from "./useV2AgentScopedThreads"

const api = vi.hoisted(() => ({ fetch: vi.fn() }))
const [uid, setUID] = createSignal<string | undefined>("user-a")
const [kg, setKG] = createSignal<string | undefined>("graph-a")
const [agent, setAgent] = createSignal("agent-a")
const [search, setSearch] = createSignal("")
const [fallback, setFallback] = createSignal<Session[]>([])

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (uid() ? { uid: uid() } : null) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({ useActiveGraphKgID: () => kg }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: api.fetch,
  fetchDittoAPI: vi.fn(),
}))

const session = (id: string, options: Partial<Session> = {}): Session => ({
  id,
  title: id,
  type: "chat",
  status: "active",
  agentId: "agent-a",
  pinned: false,
  createdAt: "2026-09-10T12:00:00Z",
  updatedAt: "2026-09-10T12:00:00Z",
  ...options,
})
const key = (kgID = "graph-a", userID = "user-a", agentID = "agent-a") => [
  "sessions",
  kgID,
  userID,
  "agent-scoped",
  agentID,
]

const clients: QueryClient[] = []
beforeEach(() => {
  setUID("user-a")
  setKG("graph-a")
  setAgent("agent-a")
  setSearch("")
  setFallback([])
  api.fetch.mockReset().mockResolvedValue({ items: [] })
})
afterEach(() => {
  cleanup()
  for (const client of clients.splice(0)) client.clear()
})

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  let lane!: ReturnType<typeof useV2AgentScopedThreads>
  function Panel() {
    lane = useV2AgentScopedThreads({
      agentId: agent,
      search,
      fallbackSessions: fallback,
    })
    return (
      <div>
        <button>Keep focus</button>
        <span data-testid="titles">
          {lane
            .sessions()
            .map((row) => row.title)
            .join(",")}
        </span>
        <span data-testid="pending">{String(lane.isPending())}</span>
        <span data-testid="capped">{String(lane.isCapped())}</span>
      </div>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<span>Shell fallback</span>}>
        <Panel />
      </Suspense>
    </QueryClientProvider>
  ))
  return { client, lane: () => lane }
}

describe("useV2AgentScopedThreads", () => {
  it("loads active off-page threads under the sessions graph/account/agent key", async () => {
    setAgent("agent/one")
    api.fetch.mockResolvedValue({
      items: [session("older", { title: "Older result" })],
    })
    const { client, lane } = mount()

    await screen.findByText("Older result")
    expect(api.fetch.mock.calls[0][0]).toBe(
      "/api/v5/chat-agents/agent%2Fone/threads?status=active"
    )
    expect(api.fetch.mock.calls[0][2].user.uid).toBe("user-a")
    expect(api.fetch.mock.calls[0][2].signal).toBeInstanceOf(AbortSignal)
    expect(client.getQueryData(key("graph-a", "user-a", "agent/one"))).toEqual({
      items: [session("older", { title: "Older result" })],
    })
    expect(lane().sessions()[0].id).toBe("older")
    await client.invalidateQueries({ queryKey: ["sessions", "graph-a"] })
    expect(api.fetch).toHaveBeenCalledTimes(2)
  })

  it("keeps the surrounding DOM and focus through cold and idle-pending reads", async () => {
    let resolve!: (value: unknown) => void
    api.fetch.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const { client, lane } = mount()
    const button = screen.getByRole("button", { name: "Keep focus" })
    button.focus()
    const removed: Node[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (node === button || node.contains(button)) removed.push(node)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    expect(lane().sessions()).toEqual([])
    expect(lane().isCapped()).toBe(false)
    expect(screen.queryByText("Shell fallback")).toBeNull()

    resolve({ items: [session("loaded")] })
    await screen.findByText("loaded")
    client.getQueryCache().find({ queryKey: key(), exact: true })!.setState({
      data: undefined,
      status: "pending",
      fetchStatus: "idle",
    })
    await waitFor(() => expect(lane().isPending()).toBe(true))
    expect(lane().sessions()).toEqual([])
    expect(screen.queryByText("Shell fallback")).toBeNull()
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(button)
    expect(removed).toEqual([])
    observer.disconnect()
  })

  it("does not reuse a different graph, account or agent's rows", async () => {
    api.fetch.mockResolvedValueOnce({ items: [session("original")] })
    const { lane } = mount()
    await screen.findByText("original")
    api.fetch.mockImplementation(() => new Promise(() => {}))
    setKG("graph-b")
    await waitFor(() => expect(lane().sessions()).toEqual([]))
    setUID("user-b")
    setAgent("agent-b")
    await waitFor(() =>
      expect(api.fetch.mock.calls.at(-1)?.[2].user.uid).toBe("user-b")
    )
    expect(screen.queryByText("original")).toBeNull()
    const calls = api.fetch.mock.calls.length
    setKG(undefined)
    setUID(undefined)
    await waitFor(() => expect(lane().sessions()).toEqual([]))
    expect(api.fetch).toHaveBeenCalledTimes(calls)
    expect(screen.queryByText("Shell fallback")).toBeNull()
  })

  it("merges known fallback rows while preserving the fetched Session metadata", async () => {
    setFallback([
      session("known", { title: "Known pinned", pinned: true }),
      session("remote", { title: "Old title", unread: false }),
    ])
    const fetched = session("remote", {
      title: "Remote title",
      unread: true,
      unreadMessages: 4,
      readToken: "server-read-token",
      metadata: { source: "mcp" },
      updatedAt: "2026-09-15T12:00:00Z",
    })
    api.fetch.mockResolvedValue({ items: [fetched] })
    const { lane } = mount()
    await screen.findByText("Remote title,Known pinned")
    expect(lane().sessions()[0]).toEqual(fetched)
    expect(lane().sessions()[1].pinned).toBe(true)
    setSearch("  KNOWN  ")
    await screen.findByText("Known pinned")
    expect(
      lane()
        .sessions()
        .map((row) => row.id)
    ).toEqual(["known"])
    expect(api.fetch).toHaveBeenCalledTimes(1)
  })

  it("reports the server cap even when a local title search hides most rows", async () => {
    api.fetch.mockResolvedValue({
      items: Array.from({ length: V2_AGENT_THREADS_LIMIT }, (_, index) =>
        session(`thread-${index}`)
      ),
    })
    const { lane } = mount()
    await waitFor(() => expect(lane().isCapped()).toBe(true))
    setSearch("thread-199")
    await screen.findByText("thread-199")
    expect(lane().sessions()).toHaveLength(1)
    expect(lane().isCapped()).toBe(true)
    expect(api.fetch).toHaveBeenCalledTimes(1)
  })

  it("exposes failure and retry without discarding readable cached rows", async () => {
    api.fetch.mockRejectedValueOnce(new Error("Unavailable"))
    const { lane } = mount()
    await waitFor(() => expect(lane().isError()).toBe(true))
    expect(lane().sessions()).toEqual([])
    expect(lane().isCapped()).toBe(false)
    api.fetch.mockResolvedValueOnce({ items: [session("recovered")] })
    await lane().refetch()
    await screen.findByText("recovered")
    api.fetch.mockRejectedValueOnce(new Error("Temporary background failure"))
    await lane().refetch()
    expect(lane().isError()).toBe(true)
    expect(
      lane()
        .sessions()
        .map((row) => row.id)
    ).toEqual(["recovered"])
  })
})

describe("mergeV2AgentSessions", () => {
  it("deduplicates stably and lets server archive state override loaded fallback", () => {
    const first = session("first")
    const second = session("second")
    const fallback = [first, second, session("archived")]
    const server = [session("archived", { status: "archived" }), first]
    expect(mergeV2AgentSessions(server, fallback)).toEqual([first, second])
    expect(fallback).toHaveLength(3)
  })
})

import { cleanup, renderHook, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AccessibleKnowledgeGraphSchema } from "@/api/accessibleKnowledgeGraphs"
import { ChatAgentSchema } from "@/api/chatAgents"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import { useAgentLocationSearch } from "./useAgentLocationSearch"

const state = vi.hoisted(() => ({
  fetch: vi.fn(),
  uid: (): string => "user-a",
  kg: () => "kg-current" as string | undefined,
  alias: (): string => "current",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: state.uid() }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => state.kg(),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => state.alias(),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => state.fetch(...args),
}))

const space = (id: string, extra = {}) =>
  AccessibleKnowledgeGraphSchema.parse({
    alias: id,
    kgID: id,
    mode: "personal",
    role: "owner",
    canRead: true,
    canWrite: true,
    ...extra,
  })
const agent = (id: string, kgId = "one") =>
  ChatAgentSchema.parse({
    id,
    kgId,
    name: id,
    mainThreadId: `${id}-main`,
  })
const page = (extra = {}) => ChatSidebarListSchema.parse(extra)

beforeEach(() => {
  state.fetch.mockReset()
  state.uid = () => "user-a"
  state.kg = () => "kg-current"
  state.alias = () => "current"
})
afterEach(cleanup)

describe("useAgentLocationSearch", () => {
  it("starts only on search and bounds Space batches, per-Space pages and concurrency", async () => {
    let active = 0
    let maxActive = 0
    state.fetch.mockImplementation(async () => {
      active++
      maxActive = Math.max(maxActive, active)
      await Promise.resolve()
      active--
      return page()
    })
    const graphs = Array.from({ length: 15 }, (_, index) =>
      space(`kg-${index}`)
    )
    graphs.push(space("not-readable", { canRead: false }))
    const { result } = renderHook(() => useAgentLocationSearch(() => graphs))
    expect(state.fetch).not.toHaveBeenCalled()
    result.search("  Ops  ")
    await waitFor(() => expect(result.busy()).toBe(false))
    expect(state.fetch).toHaveBeenCalledTimes(12)
    expect(maxActive).toBe(3)
    expect(result.totalSpaces()).toBe(15)
    for (const [url, , options] of state.fetch.mock.calls) {
      const params = new URL(url, "https://example.test").searchParams
      expect(params.get("view")).toBe("agents")
      expect(params.get("q")).toBe("Ops")
      expect(params.get("agentLimit")).toBe("30")
      expect(params.get("kg")).not.toBe("not-readable")
      expect(options.user.uid).toBe("user-a")
      expect(options.method).toBeUndefined()
    }
    await result.nextSpaces()
    expect(state.fetch).toHaveBeenCalledTimes(15)
  })

  it("merges pages by agent ID and passes each returned cursor with the same query and Space", async () => {
    state.fetch
      .mockResolvedValueOnce(
        page({ agents: [agent("Ops")], agentNextCursor: "next" })
      )
      .mockResolvedValueOnce(page({ agents: [agent("Ops"), agent("Ops 2")] }))
    const graph = space("one")
    const { result } = renderHook(() => useAgentLocationSearch(() => [graph]))
    result.search("Ops")
    await waitFor(() => expect(result.busy()).toBe(false))
    await result.loadMore(graph)
    expect(result.pages().one?.agents.map((item) => item.id)).toEqual([
      "Ops",
      "Ops 2",
    ])
    const url = new URL(state.fetch.mock.calls[1]?.[0], "https://example.test")
    expect(url.searchParams.get("agentCursor")).toBe("next")
    expect(url.searchParams.get("kg")).toBe("one")
    expect(url.searchParams.get("q")).toBe("Ops")
    expect(result.pages().one?.nextCursor).toBe("")
  })

  it("rejects cross-Space rows and marks failures incomplete instead of declaring no match", async () => {
    state.fetch
      .mockResolvedValueOnce(page({ agents: [agent("Ops", "wrong")] }))
      .mockRejectedValueOnce(new Error("Forbidden"))
    const { result } = renderHook(() =>
      useAgentLocationSearch(() => [space("one"), space("two")])
    )
    result.search("Ops")
    await waitFor(() => expect(result.busy()).toBe(false))
    expect(result.pages().one?.agents).toEqual([])
    expect(result.pages().one?.incomplete).toBe(true)
    expect(result.pages().two?.status).toBe("error")
  })

  it("cancels stale results on a new query or account/Space/access change", async () => {
    const [uid, setUid] = createSignal("user-a")
    state.uid = uid
    const [graphs, setGraphs] = createSignal([space("one")])
    let resolveFirst!: (result: unknown) => void
    state.fetch
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockResolvedValue(page({ agents: [agent("New")] }))
    const { result } = renderHook(() => useAgentLocationSearch(graphs))
    result.search("Old")
    const firstSignal = state.fetch.mock.calls[0]?.[2].signal as AbortSignal
    result.search("New")
    expect(firstSignal.aborted).toBe(true)
    await waitFor(() => expect(result.busy()).toBe(false))
    resolveFirst(page({ agents: [agent("Old")] }))
    await Promise.resolve()
    expect(result.pages().one?.agents.map((item) => item.id)).toEqual(["New"])

    setGraphs([space("one")])
    expect(result.query()).toBe("New")
    expect(result.pages().one?.agents).toHaveLength(1)
    setGraphs([space("one", { canRead: false })])
    expect(result.query()).toBeNull()
    expect(result.pages()).toEqual({})
    setGraphs([space("one")])
    result.search("New")
    await waitFor(() => expect(result.busy()).toBe(false))
    setUid("user-b")
    expect(result.query()).toBeNull()
    expect(result.pages()).toEqual({})
  })

  it("stops repeated cursors and exposes retryable errors without discarding earlier matches", async () => {
    state.fetch
      .mockResolvedValueOnce(
        page({ agents: [agent("Ops")], agentNextCursor: "next" })
      )
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(
        page({ agents: [agent("Ops 2")], agentNextCursor: "next" })
      )
    const graph = space("one")
    const { result } = renderHook(() => useAgentLocationSearch(() => [graph]))
    result.search("Ops")
    await waitFor(() => expect(result.busy()).toBe(false))
    await result.loadMore(graph)
    expect(result.pages().one?.status).toBe("error")
    expect(result.pages().one?.agents).toHaveLength(1)
    await result.loadMore(graph, true)
    expect(result.pages().one?.agents).toHaveLength(2)
    expect(result.pages().one?.incomplete).toBe(true)
    expect(result.pages().one?.nextCursor).toBe("")
  })

  it("retains results for the same user/alias through a transient unresolved graph", async () => {
    const [revision, setRevision] = createSignal(0)
    const [kg, setKg] = createSignal<string | undefined>("kg-current")
    const [alias, setAlias] = createSignal("current")
    const [graphs, setGraphs] = createSignal([space("one")])
    state.uid = () => (revision(), "user-a")
    state.kg = kg
    state.alias = () => (revision(), alias())
    state.fetch.mockResolvedValue(page({ agents: [agent("Ops")] }))
    const { result } = renderHook(() => useAgentLocationSearch(graphs))
    result.search("Ops")
    await waitFor(() => expect(result.busy()).toBe(false))
    const original = result.pages()
    setRevision(1)
    setKg(undefined)
    expect(result.pages()).toBe(original)
    expect(result.query()).toBe("Ops")
    setKg("kg-current")
    setGraphs([space("one")])
    expect(result.pages()).toBe(original)
    expect(state.fetch).toHaveBeenCalledOnce()
    setAlias("different-space")
    expect(result.query()).toBeNull()
    expect(result.pages()).toEqual({})
  })
})

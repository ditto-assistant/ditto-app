import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import { useChatSectionThreads } from "./useChatSectionThreads"

const state = vi.hoisted(() => ({
  uid: () => "viewer" as string | undefined,
  graph: () => "space-a" as string | undefined,
  fetch: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (state.uid() ? { uid: state.uid() } : null) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => state.graph(),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => state.fetch(...args),
}))
const row = (id: string, title = id): Session => ({
  id,
  title,
  type: "chat",
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-10-26T12:00:00Z",
  updatedAt: "2026-10-26T12:00:00Z",
})
const clients: QueryClient[] = []
function mount(
  ids: () => string[],
  loaded: () => Session[] = () => [],
  onResolved?: (sessions: Session[]) => void
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  let hook!: ReturnType<typeof useChatSectionThreads>
  function Consumer() {
    hook = useChatSectionThreads(ids, loaded, onResolved)
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Consumer />
    </QueryClientProvider>
  ))
  return { hook, client, view }
}
beforeEach(() => {
  state.fetch.mockReset()
  state.uid = () => "viewer"
  state.graph = () => "space-a"
})
afterEach(() => {
  cleanup()
  for (const client of clients.splice(0)) client.clear()
})

describe("filed chat metadata", () => {
  it("resolves an old filed ID independently of recent pagination and does not refetch loaded rows", async () => {
    state.fetch.mockResolvedValue({
      item: row("old", "Older filed discussion"),
    })
    const [ids, setIds] = createSignal(["recent", "old", "old"])
    const { hook, client } = mount(ids, () => [row("recent")])
    await waitFor(() =>
      expect(hook.records().old?.title).toBe("Older filed discussion")
    )
    expect(state.fetch).toHaveBeenCalledOnce()
    const url = new URL(state.fetch.mock.calls[0][0], "https://fixture.invalid")
    expect(url.pathname).toContain("/viewer/chat-sidebar/items/old")
    expect(url.searchParams.get("kg")).toBe("space-a")
    expect(
      client.getQueryData([
        "sessions",
        "space-a",
        "viewer",
        "section-item",
        "old",
      ])
    ).toBeDefined()
    setIds(["recent"])
    await waitFor(() => expect(hook.records()).toEqual({}))
    expect(hook.loading()).toBe(false)
    expect(state.fetch).toHaveBeenCalledOnce()
  })

  it("adopts each resolved chat while another lookup remains pending", async () => {
    const [registered, setRegistered] = createSignal<Session[]>([])
    const complete = new Map<string, (value: { item: Session }) => void>()
    state.fetch.mockImplementation((path: string) => {
      const id = new URL(path, "https://fixture.invalid").pathname
        .split("/")
        .at(-1)!
      return new Promise((resolve) => complete.set(id, resolve))
    })
    const adopt = vi.fn((sessions: Session[]) =>
      setRegistered((previous) => [...previous, ...sessions])
    )
    const { hook, client } = mount(() => ["quick", "slow"], registered, adopt)
    await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2))
    const quick = row("quick", "Ready to rename")
    complete.get("quick")!({ item: quick })
    await waitFor(() => expect(adopt).toHaveBeenCalledExactlyOnceWith([quick]))
    expect(registered()).toEqual([quick])
    expect(hook.loading()).toBe(true)
    expect(client.isFetching()).toBe(1)
    expect(hook.records().slow).toBeUndefined()
    const slow = row("slow")
    complete.get("slow")!({ item: slow })
    await waitFor(() => expect(registered()).toEqual([quick, slow]))
    expect(adopt).toHaveBeenCalledTimes(2)
    expect(adopt).toHaveBeenLastCalledWith([slow])
    expect(state.fetch).toHaveBeenCalledTimes(2)
    expect(hook.loading()).toBe(false)
  })

  it("rejects a response for another chat without registering it", async () => {
    const adopt = vi.fn()
    state.fetch.mockResolvedValue({ item: row("different-chat") })
    const { hook } = mount(
      () => ["requested-chat"],
      () => [],
      adopt
    )
    await waitFor(() => expect(hook.failed().has("requested-chat")).toBe(true))
    expect(hook.records()).toEqual({})
    expect(adopt).not.toHaveBeenCalled()
  })

  it("keeps archived metadata hidden and adopts it again after Undo invalidates it", async () => {
    const active = row("filed")
    const archived = { ...active, status: "archived" as const }
    state.fetch
      .mockResolvedValueOnce({ item: active })
      .mockResolvedValue({ item: archived })
    const [registered, setRegistered] = createSignal<Session[]>([])
    const adopt = vi.fn((sessions: Session[]) =>
      setRegistered((previous) => [
        ...sessions,
        ...previous.filter(
          (item) => !sessions.some((next) => next.id === item.id)
        ),
      ])
    )
    const { hook, client } = mount(
      () => ["filed"],
      () => registered().filter((item) => item.status === "active"),
      adopt
    )
    await waitFor(() => expect(adopt).toHaveBeenCalledExactlyOnceWith([active]))
    // Mirror updateThread: patch registered metadata, prune the archived row,
    // then invalidate the session queries. The section membership remains.
    setRegistered([archived])
    setRegistered([])
    await client.invalidateQueries({
      queryKey: ["sessions", "space-a", "viewer"],
    })
    await waitFor(() => expect(hook.loading()).toBe(false))
    expect(adopt).toHaveBeenCalledOnce()
    expect(registered()).toEqual([])
    expect(hook.records().filed?.status).toBe("archived")

    // Undo PATCH has succeeded. Invalidation is the only notification for a
    // chat that is no longer registered or present in a loaded recent page.
    state.fetch.mockResolvedValue({ item: active })
    await client.invalidateQueries({
      queryKey: ["sessions", "space-a", "viewer"],
    })
    await waitFor(() => expect(registered()).toEqual([active]))
    expect(adopt).toHaveBeenCalledTimes(2)
    expect(hook.loading()).toBe(false)
  })

  it("coalesces invalidations and ignores ordinary cache writes", async () => {
    state.fetch.mockImplementation(async (path: string) => {
      const id = new URL(path, "https://fixture.invalid").pathname
        .split("/")
        .at(-1)!
      return { item: { ...row(id), status: "archived" } }
    })
    const { hook, client } = mount(() => ["one", "two"])
    await waitFor(() => expect(Object.keys(hook.records())).toHaveLength(2))
    expect(state.fetch).toHaveBeenCalledTimes(2)
    const oneKey = ["sessions", "space-a", "viewer", "section-item", "one"]
    client.setQueryData(oneKey, { item: row("one", "Unrelated cache write") })
    await Promise.resolve()
    expect(state.fetch).toHaveBeenCalledTimes(2)
    await client.invalidateQueries({
      queryKey: ["sessions", "space-a", "viewer"],
    })
    await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(4))
    await waitFor(() => expect(hook.loading()).toBe(false))
    expect(state.fetch).toHaveBeenCalledTimes(4)
  })

  it("ignores old-scope invalidations and cancels queued refreshes on scope change or disposal", async () => {
    const [graph, setGraph] = createSignal("space-a")
    state.graph = graph
    state.fetch.mockResolvedValue({
      item: { ...row("filed"), status: "archived" },
    })
    const { hook, client, view } = mount(() => ["filed"])
    await waitFor(() => expect(hook.loading()).toBe(false))
    expect(state.fetch).toHaveBeenCalledOnce()
    setGraph("space-b")
    await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(hook.loading()).toBe(false))
    await client.invalidateQueries({
      queryKey: ["sessions", "space-a", "viewer"],
    })
    await Promise.resolve()
    expect(state.fetch).toHaveBeenCalledTimes(2)

    const invalidateB = client.invalidateQueries({
      queryKey: ["sessions", "space-b", "viewer"],
    })
    setGraph("space-c")
    await invalidateB
    await waitFor(() => expect(hook.loading()).toBe(false))
    expect(state.fetch).toHaveBeenCalledTimes(3)
    expect(state.fetch.mock.calls[2][0]).toContain("kg=space-c")

    const invalidateC = client.invalidateQueries({
      queryKey: ["sessions", "space-c", "viewer"],
    })
    view.unmount()
    await invalidateC
    await Promise.resolve()
    expect(state.fetch).toHaveBeenCalledTimes(3)
  })

  it("keeps failed IDs explicit and resolves them only after retry", async () => {
    state.fetch
      .mockRejectedValueOnce(new Error("temporarily unavailable"))
      .mockResolvedValueOnce({ item: row("missing") })
    const { hook } = mount(() => ["missing"])
    await waitFor(() => expect(hook.failed().has("missing")).toBe(true))
    expect(hook.records()).toEqual({})
    expect(hook.loading()).toBe(false)
    expect(state.fetch).toHaveBeenCalledOnce()
    hook.retry()
    await waitFor(() => expect(hook.records().missing?.id).toBe("missing"))
    expect(hook.failed().size).toBe(0)
    expect(state.fetch).toHaveBeenCalledTimes(2)
  })

  it("isolates account and Space results and ignores late responses from the old scope", async () => {
    const [graph, setGraph] = createSignal<string | undefined>("space-a")
    const [uid, setUid] = createSignal<string | undefined>("viewer")
    state.graph = graph
    state.uid = uid
    let resolveOld!: (value: { item: Session }) => void
    state.fetch.mockImplementation((path: string) =>
      path.includes("kg=space-a")
        ? new Promise((resolve) => {
            resolveOld = resolve
          })
        : Promise.resolve({ item: row("same", "New Space title") })
    )
    const adopt = vi.fn()
    const { hook, client } = mount(
      () => ["same"],
      () => [],
      adopt
    )
    await waitFor(() => expect(state.fetch).toHaveBeenCalledOnce())
    setGraph("space-b")
    await waitFor(() =>
      expect(hook.records().same?.title).toBe("New Space title")
    )
    resolveOld({ item: row("same", "Old Space title") })
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(hook.records().same?.title).toBe("New Space title")
    expect(adopt).toHaveBeenCalledExactlyOnceWith([
      row("same", "New Space title"),
    ])
    setUid(undefined)
    await waitFor(() => expect(hook.records()).toEqual({}))
    expect(hook.failed().size).toBe(0)
    expect(hook.loading()).toBe(false)
    expect(state.fetch).toHaveBeenCalledTimes(2)
    setUid("other-user")
    await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(3))
    expect(state.fetch.mock.calls[2][0]).toContain("/other-user/")
  })
})

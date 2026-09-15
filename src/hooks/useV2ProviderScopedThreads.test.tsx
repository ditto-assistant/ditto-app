import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import { useV2ProviderScopedThreads } from "./useV2ProviderScopedThreads"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
const [principal, setPrincipal] = createSignal({ uid: "sidebar-user" } as User)
const [kgID, setKgID] = createSignal<string | undefined>("")
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: principal }) }))
vi.mock("@/hooks/useActiveGraph", () => ({ useActiveGraphKgID: () => kgID }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))

const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id,
  title: id,
  type: "chat",
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-09-01T12:00:00Z",
  updatedAt: "2026-09-01T12:00:00Z",
  ...extra,
})
const page = (
  items: Session[],
  pinned: Session[] = [],
  nextCursor = "",
  pinnedCursor = ""
) =>
  ChatSidebarListSchema.parse({
    items,
    nextCursor,
    pinned: { items: pinned, nextCursor: pinnedCursor },
  })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
let client: QueryClient
beforeEach(() => {
  mocks.fetch.mockReset()
  setPrincipal({ uid: "sidebar-user" } as User)
  setKgID("")
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
})
afterEach(() => {
  cleanup()
  client.clear()
})

function mount(options: Parameters<typeof useV2ProviderScopedThreads>[0]) {
  let lane!: ReturnType<typeof useV2ProviderScopedThreads>
  const Probe = () => {
    lane = useV2ProviderScopedThreads(options)
    return (
      <>
        <input aria-label="Persistent input" />
        <p data-testid="rows">
          {lane
            .sessions()
            .map((row) => row.title)
            .join(",")}
        </p>
      </>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p data-testid="outer-fallback">Loading shell</p>}>
        <Probe />
      </Suspense>
    </QueryClientProvider>
  ))
  return lane
}

describe("V2 provider scoped threads", () => {
  it("continues pinned pagination after recents end and deduplicates both lanes", async () => {
    const first = session("recent")
    mocks.fetch
      .mockResolvedValueOnce(
        page([first], [session("pinned-1", { pinned: true })], "", "pins-2")
      )
      .mockResolvedValueOnce(
        page([first], [session("pinned-2", { pinned: true })], "", "pins-3")
      )
      .mockResolvedValueOnce(
        page([first], [session("pinned-3", { pinned: true })])
      )
    const lane = mount({ provider: () => "telegram", search: () => "" })
    await waitFor(() => expect(lane.sessions()).toHaveLength(2))
    expect(lane.hasNextPage()).toBe(true)
    await lane.fetchNextPage()
    await waitFor(() => expect(lane.sessions()).toHaveLength(3))
    const secondUrl = new URL(
      mocks.fetch.mock.calls[1][0],
      "https://example.test"
    )
    expect(secondUrl.searchParams.get("pinnedCursor")).toBe("pins-2")
    expect(secondUrl.searchParams.get("cursor")).toBeNull()
    expect(secondUrl.searchParams.get("limit")).toBe("1")
    expect(secondUrl.searchParams.get("pinnedLimit")).toBe("30")
    await lane.fetchNextPage()
    await waitFor(() => expect(lane.sessions()).toHaveLength(4))
    expect(lane.hasNextPage()).toBe(false)
    expect(mocks.fetch.mock.calls[0][2]).toMatchObject({
      user: principal(),
      signal: expect.any(AbortSignal),
    })
  })

  it("retains loaded pinned rows, lets server metadata and tombstones win, and sorts by activity", async () => {
    const pending = deferred<ReturnType<typeof page>>()
    mocks.fetch.mockReturnValue(pending.promise)
    const loaded = session("old-pin", { pinned: true })
    const lane = mount({
      provider: () => "ditto",
      search: () => "",
      fallbackSessions: () => [loaded, session("updated"), session("archived")],
    })
    const input = screen.getByRole("textbox", { name: "Persistent input" })
    input.focus()
    const removed: Node[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (node === input || node.contains(input)) removed.push(node)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    expect(lane.sessions()).toHaveLength(3)
    expect(screen.queryByTestId("outer-fallback")).toBeNull()
    pending.resolve(
      page([
        session("updated", {
          title: "Server title",
          metadata: { provider: "ditto" },
          updatedAt: "2026-09-02T12:00:00Z",
        }),
        session("archived", { status: "archived" }),
        session("aaa"),
        session("zzz"),
      ])
    )
    await waitFor(() =>
      expect(lane.sessions().map((row) => row.id)).toEqual([
        "updated",
        "aaa",
        "old-pin",
        "zzz",
      ])
    )
    expect(lane.sessions()[0].title).toBe("Server title")
    expect(lane.sessions().find((row) => row.id === "old-pin")).toBe(loaded)
    expect(document.activeElement).toBe(input)
    expect(screen.queryByTestId("outer-fallback")).toBeNull()
    expect(removed).toEqual([])
    observer.disconnect()
  })

  it("isolates graph, user, router and debounced search while canceling stale requests", async () => {
    const old = deferred<ReturnType<typeof page>>()
    mocks.fetch
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue(page([session("needle server")]))
    const [search, setSearch] = createSignal("")
    const [provider, setProvider] = createSignal("ditto")
    const [router, setRouter] = createSignal("")
    const lane = mount({
      provider,
      router,
      search,
      fallbackSessions: () => [
        session("needle loaded"),
        session("other loaded"),
      ],
    })
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    const signal = mocks.fetch.mock.calls[0][2].signal as AbortSignal
    setKgID("app_work_workspace-user")
    setPrincipal({ uid: "second-user" } as User)
    setProvider("")
    setRouter("router/second")
    setSearch("needle")
    await waitFor(() => expect(signal.aborted).toBe(true))
    await waitFor(() => expect(lane.isSearchPending()).toBe(false))
    await waitFor(() =>
      expect(lane.sessions().map((row) => row.id)).toContain("needle server")
    )
    const calls = mocks.fetch.mock.calls
    const latestUrl = new URL(calls.at(-1)![0], "https://example.test")
    expect(latestUrl.pathname).toBe("/api/v3/users/second-user/chat-sidebar")
    expect(latestUrl.searchParams.get("kg")).toBe("app_work_workspace-user")
    expect(latestUrl.searchParams.get("provider")).toBe("router")
    expect(latestUrl.searchParams.get("router")).toBe("router/second")
    expect(latestUrl.searchParams.get("q")).toBe("needle")
    expect(calls.at(-1)![2].user.uid).toBe("second-user")
    old.resolve(page([session("wrong account")]))
    await Promise.resolve()
    expect(lane.sessions().map((row) => row.id)).toEqual([
      "needle loaded",
      "needle server",
    ])
    expect(screen.queryByTestId("outer-fallback")).toBeNull()
  })

  it("keeps cold disabled queries from reading pending data or fetching", () => {
    setKgID(undefined)
    const lane = mount({ provider: () => "ditto", search: () => "" })
    expect(lane.sessions()).toEqual([])
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(screen.queryByTestId("outer-fallback")).toBeNull()
  })
})

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { useAppScopedThreads } from "./useAppScopedThreads"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"

const api = vi.hoisted(() => ({ fetch: vi.fn() }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    api.fetch(...args) ??
    Promise.resolve({
      items: [],
      nextCursor: "",
      pinned: { items: [], nextCursor: "" },
    }),
}))

afterEach(() => {
  cleanup()
  api.fetch.mockReset()
})

it("settles a search longer than the server query limit", async () => {
  const client = new QueryClient()
  const [search, setSearch] = createSignal("")
  let lane!: ReturnType<typeof useAppScopedThreads>
  function History() {
    lane = useAppScopedThreads({ provider: () => "groupme", search })
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <History />
    </QueryClientProvider>
  ))
  setSearch("  " + "a".repeat(129))
  flush()
  expect(lane.isSearchPending()).toBe(true)
  await waitFor(() => expect(lane.isSearchPending()).toBe(false))
  setSearch("a".repeat(128) + "b")
  flush()
  expect(lane.isSearchPending()).toBe(false)
  view.unmount()
  client.clear()
})

it("advances the GroupMe catalog cursor through the shared pagination control", async () => {
  const urls: URL[] = []
  api.fetch.mockImplementation(async (builder: (uid: string) => string) => {
    const url = new URL(builder("user"), "https://fixture.invalid")
    urls.push(url)
    const offset = url.searchParams.get("cursor") === "next-30" ? 30 : 0
    return {
      items: Array.from({ length: 30 }, (_, i) => ({
        id: `groupme-${offset + i}`,
      })),
      nextCursor: offset ? "" : "next-30",
      pinned: { items: [], nextCursor: "" },
    }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let lane!: ReturnType<typeof useAppScopedThreads>
  function Catalog() {
    lane = useAppScopedThreads({ provider: () => "groupme", search: () => "" })
    return (
      <InfiniteListSentinel
        hasMore={lane.hasNextPage}
        isFetching={lane.isFetching}
        fetchNext={() => void lane.fetchNextPage()}
        label="GroupMe chats"
        quiet
      />
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Catalog />
    </QueryClientProvider>
  ))
  await waitFor(() => expect(lane.sessions()).toHaveLength(30))
  expect(urls).toHaveLength(1)
  fireEvent.click(
    screen.getByRole("button", { name: "Load older GroupMe chats" })
  )
  await waitFor(() => expect(lane.sessions()).toHaveLength(60))
  expect(urls).toHaveLength(2)
  expect(urls[1].searchParams.get("provider")).toBe("groupme")
  expect(urls[1].searchParams.get("cursor")).toBe("next-30")
  expect(lane.hasNextPage()).toBe(false)
  view.unmount()
  client.clear()
})

it("does not re-read an expired owner accessor during cache teardown events", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let ownerExpired = false
  const agentId = vi.fn(() => {
    if (ownerExpired) throw new Error("Expired Show owner accessor")
    return "research"
  })
  function Lane() {
    useAppScopedThreads({ provider: () => "", agentId, search: () => "" })
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Lane />
    </QueryClientProvider>
  ))
  await waitFor(() => expect(client.isFetching()).toBe(0))
  // A Space change invalidates the Show accessor before all query observers
  // have finished cleanup. Cache notifications are synchronous/reentrant.
  ownerExpired = true
  const reads = agentId.mock.calls.length
  expect(() => client.setQueryData(["other-lane"], [])).not.toThrow()
  expect(agentId).toHaveBeenCalledTimes(reads)
  expect(() => view.unmount()).not.toThrow()
  client.clear()
})

it("updates the observed cache key when the Ditto changes", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const [agentId, setAgentId] = createSignal("research")
  let lane!: ReturnType<typeof useAppScopedThreads>
  function Lane() {
    lane = useAppScopedThreads({
      provider: () => "",
      agentId,
      search: () => "",
    })
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Lane />
    </QueryClientProvider>
  ))
  await waitFor(() => expect(client.isFetching()).toBe(0))
  setAgentId("planning")
  await waitFor(() => expect(client.isFetching()).toBe(0))
  const publish = (owner: string, id: string) =>
    client.setQueryData(
      ["sessions", "", "user", "app-scoped", `agent:${owner}`, ""],
      {
        pages: [{ items: [{ id }], pinned: { items: [] } }],
        pageParams: [{ recent: "", pinned: "" }],
      }
    )
  publish("planning", "planning-chat")
  flush()
  expect(lane.sessions().map((row) => row.id)).toEqual(["planning-chat"])
  publish("research", "other-ditto-chat")
  flush()
  expect(lane.sessions().map((row) => row.id)).toEqual(["planning-chat"])
  view.unmount()
  client.clear()
})

it("requests status=archived in an isolated cache key for archived app lanes", async () => {
  const urls: URL[] = []
  api.fetch.mockImplementation(async (builder: (uid: string) => string) => {
    const url = new URL(builder("user"), "https://fixture.invalid")
    urls.push(url)
    return {
      items: [{ id: "external:googlemessages-archived-1", status: "archived" }],
      nextCursor: "",
      pinned: { items: [], nextCursor: "" },
    }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let lane!: ReturnType<typeof useAppScopedThreads>
  function ArchivedLane() {
    lane = useAppScopedThreads({
      provider: () => "googlemessages",
      status: () => "archived",
      search: () => "",
    })
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <ArchivedLane />
    </QueryClientProvider>
  ))
  await waitFor(() =>
    expect(lane.sessions().map((row) => row.id)).toEqual([
      "external:googlemessages-archived-1",
    ])
  )
  expect(urls).toHaveLength(1)
  expect(urls[0].searchParams.get("provider")).toBe("googlemessages")
  expect(urls[0].searchParams.get("status")).toBe("archived")
  view.unmount()
  client.clear()
})

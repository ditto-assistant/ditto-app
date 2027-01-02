import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, Errored, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
import { DittoHTTPError } from "@/types/errors"
import { useAgentTransfer, useArtifactOwnerAgents } from "./useChatAgents"

afterEach(cleanup)

it.each([204, 404, 500])(
  "handles a %i transfer lookup without mistaking a failure for an empty result",
  async (status) => {
    mocks.fetch.mockReset()
    if (status === 204) mocks.fetch.mockResolvedValue(undefined)
    else
      mocks.fetch.mockRejectedValue(new DittoHTTPError(status, "Lookup failed"))
    const client = new QueryClient()
    function Transfer() {
      const query = useAgentTransfer(() => "ops")
      return (
        <p>
          {query.isError
            ? "Failed"
            : query.isSuccess && query.data === null
              ? "Empty"
              : "Pending"}
        </p>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Transfer />
      </QueryClientProvider>
    ))
    await screen.findByText(status === 500 ? "Failed" : "Empty")
    client.clear()
  }
)

it("keeps rejected owner lookups in the real query's retry UI without replacing the feed", async () => {
  mocks.fetch.mockRejectedValueOnce(new Error("Lookup failed"))
  mocks.fetch.mockResolvedValue({
    agents: [{ id: "pending-agent", mainThreadId: "pending-main" }],
  })
  const client = new QueryClient()
  function Picker() {
    const query = useArtifactOwnerAgents(() => ["pending-agent"], {
      rejectLookupErrors: true,
    })
    return (
      <>
        <p>
          {query.isError
            ? "Lookup failed"
            : query.isFetching
              ? "Loading"
              : "Resolved"}
        </p>
        <button onClick={() => void query.refetch()}>Retry lookup</button>
      </>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Errored fallback={<p>Feed replaced</p>}>
        <p>Chat feed</p>
        <Picker />
      </Errored>
    </QueryClientProvider>
  ))
  await screen.findByText("Lookup failed")
  expect(screen.getByText("Chat feed")).toBeInTheDocument()
  expect(screen.queryByText("Feed replaced")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Retry lookup" }))
  await screen.findByText("Resolved")
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
  client.clear()
})

it("bounds cold artifact owner lookups and returns all matches", async () => {
  let inFlight = 0,
    peak = 0
  mocks.fetch.mockReset().mockImplementation(async () => {
    peak = Math.max(peak, ++inFlight)
    await new Promise((resolve) => setTimeout(resolve, 5))
    inFlight--
    return { agents: [], item: { id: "main", title: "Owner" } }
  })
  const client = new QueryClient()
  const ids = Array.from({ length: 12 }, (_, i) => String(i))
  function Picker() {
    const query = useArtifactOwnerAgents(() => ids)
    return <p>{query.isSuccess ? query.data.length : 0} owners</p>
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Picker />
    </QueryClientProvider>
  ))
  await screen.findByText("12 owners")
  expect(peak).toBe(4)
  expect(mocks.fetch).toHaveBeenCalledTimes(12)
  client.clear()
})

it("rebuilds the owner query only when the owners change (DITTO-4174)", async () => {
  mocks.fetch.mockReset().mockResolvedValue({
    agents: [],
    item: { id: "main", title: "Owner" },
  })
  const client = new QueryClient()
  const defaults = vi.spyOn(client, "defaultQueryOptions")
  const [ids, setIds] = createSignal<readonly string[]>(["b", "a"])
  function Picker() {
    const query = useArtifactOwnerAgents(ids)
    return <p>{query.isSuccess ? query.data.length : 0} owners</p>
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Picker />
    </QueryClientProvider>
  ))
  await screen.findByText("2 owners")
  const settled = defaults.mock.calls.length
  // The Files directory derives these ids from other queries and hands over
  // a fresh array on every recompute. Same owners, any order or duplicates:
  // the query options must not be rebuilt, or the rebuild feeds back into
  // those queries and the flush never ends.
  for (const next of [
    ["a", "b"],
    ["b", "a", "a"],
    ["", "a", "b"],
  ]) {
    setIds(next)
    flush()
  }
  expect(defaults.mock.calls.length).toBe(settled)
  setIds(["a", "b", "c"])
  flush()
  expect(defaults.mock.calls.length).toBeGreaterThan(settled)
  await screen.findByText("3 owners")
  client.clear()
})

it("returns deleted owners with their old name only when asked", async () => {
  mocks.fetch.mockReset().mockImplementation(async (url: () => string) => {
    if (!url().includes("status=deleted"))
      throw new DittoHTTPError(404, "Not found")
    return {
      agents: [
        { id: "gone", name: "Old name", status: "deleted" },
        { id: "other", name: "Not asked for", status: "deleted" },
      ],
    }
  })
  const client = new QueryClient()
  function Names(props: { includeDeleted?: boolean }) {
    const query = useArtifactOwnerAgents(() => ["gone"], {
      includeDeleted: props.includeDeleted,
    })
    return (
      <p>
        {query.isSuccess && !query.isFetching
          ? `Found: ${query.data.map((agent) => agent.name).join()}.`
          : "Loading"}
      </p>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Names />
      <Names includeDeleted />
    </QueryClientProvider>
  ))
  await screen.findByText("Found: Old name.")
  await screen.findByText("Found: .")
  client.clear()
})

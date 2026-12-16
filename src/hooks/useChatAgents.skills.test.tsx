import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { Errored } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
import { useArtifactOwnerAgents } from "./useChatAgents"

afterEach(cleanup)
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

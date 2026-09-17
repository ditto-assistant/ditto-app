import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { useAppScopedThreads } from "./useAppScopedThreads"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async () => ({
    items: [],
    nextCursor: "",
    pinned: { items: [], nextCursor: "" },
  }),
}))

afterEach(cleanup)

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
  expect(lane.sessions().map((row) => row.id)).toEqual(["planning-chat"])
  publish("research", "other-ditto-chat")
  expect(lane.sessions().map((row) => row.id)).toEqual(["planning-chat"])
  view.unmount()
  client.clear()
})

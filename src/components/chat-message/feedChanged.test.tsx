import { cleanup, renderHook } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resetFeedReloads, useFeedChanged } from "./feedChanged"

const address = {
  pairId: "pair-1",
  graph: "",
  session: "thread-1",
  revision: "3",
}

function setup(queryFn: () => Promise<unknown>) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // An observed feed query, so invalidation refetches it.
  const observer = new QueryObserver(client, {
    queryKey: ["conversations", "uid", address.graph, address.session],
    queryFn,
    staleTime: Infinity,
  })
  const unsubscribe = observer.subscribe(() => {})
  const changed = renderHook(() => useFeedChanged(), {
    wrapper: (props) => (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    ),
  }).result
  return { changed, unsubscribe }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

beforeEach(() => resetFeedReloads())
afterEach(() => cleanup())

describe("useFeedChanged", () => {
  it("asks for one reload per stale revision while the reload succeeds", async () => {
    const queryFn = vi.fn().mockResolvedValue({ pages: [], pageParams: [] })
    const { changed, unsubscribe } = setup(queryFn)
    await settle()
    queryFn.mockClear()
    changed(address)
    await settle()
    changed(address)
    await settle()
    expect(queryFn).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it("a failed reload releases its claim, so the next 409 can ask again", async () => {
    const queryFn = vi.fn().mockResolvedValue({ pages: [], pageParams: [] })
    const { changed, unsubscribe } = setup(queryFn)
    await settle()
    queryFn.mockClear()
    queryFn.mockRejectedValueOnce(new Error("offline"))
    changed(address)
    await settle()
    changed(address)
    await settle()
    expect(queryFn).toHaveBeenCalledTimes(2)
    unsubscribe()
  })
})

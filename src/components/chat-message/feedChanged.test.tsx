import { cleanup, renderHook } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/solid-query"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest"
import { resetFeedReloads, useFeedChanged } from "./feedChanged"

const address = {
  pairId: "pair-1",
  graph: "",
  session: "thread-1",
  revision: "3",
}
const queryKey = ["conversations", "uid", address.graph, address.session]

type FeedFetch = () => Promise<unknown>

async function setup(queryFn: Mock<FeedFetch>) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // An observed feed query, so invalidation refetches it.
  const observer = new QueryObserver(client, {
    queryKey,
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
  // Wait for the observer's own first fetch, then count only reloads.
  await vi.waitFor(() =>
    expect(client.getQueryState(queryKey)?.status).toBe("success")
  )
  queryFn.mockClear()
  const fetchStatus = () => client.getQueryState(queryKey)?.fetchStatus
  return { changed, unsubscribe, fetchStatus }
}

beforeEach(() => resetFeedReloads())
afterEach(() => cleanup())

describe("useFeedChanged", () => {
  it("asks for one reload per stale revision while the reload succeeds", async () => {
    const queryFn = vi
      .fn<FeedFetch>()
      .mockResolvedValue({ pages: [], pageParams: [] })
    const { changed, unsubscribe, fetchStatus } = await setup(queryFn)
    changed(address)
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(fetchStatus()).toBe("idle"))
    // The same revision again: claimed, so no refetch starts at all.
    changed(address)
    expect(fetchStatus()).toBe("idle")
    expect(queryFn).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it("a failed reload releases its claim, so the next 409 can ask again", async () => {
    const queryFn = vi
      .fn<FeedFetch>()
      .mockResolvedValue({ pages: [], pageParams: [] })
    const { changed, unsubscribe } = await setup(queryFn)
    queryFn.mockRejectedValueOnce(new Error("offline"))
    changed(address)
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1))
    // Ask until the released claim lets a second reload start. With the claim
    // kept, every ask is refused and this times out.
    await vi.waitFor(() => {
      changed(address)
      expect(queryFn).toHaveBeenCalledTimes(2)
    })
    unsubscribe()
  })
})

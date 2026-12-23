import { renderHook, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createMemo, createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { untrackedQueryData, useQueryCacheRevision } from "./untrackedQueryData"
import type { JSX } from "@solidjs/web"

/**
 * Behavioural oracle rather than a source assertion: make reading `data`
 * touch a signal, and prove a memo built on the helper does NOT subscribe to
 * it — while a change to `dataUpdatedAt` does recompute it.
 */
describe("untrackedQueryData", () => {
  it("does not subscribe to the data getter, but follows dataUpdatedAt", () => {
    createRoot((dispose) => {
      const [dataReads, setDataReads] = createSignal(0, { ownedWrite: true })
      const [dataUpdatedAt, setDataUpdatedAt] = createSignal(1, {
        ownedWrite: true,
      })
      let value = "first"
      const query = {
        get data() {
          // A tracked read here would subscribe the memo to `dataReads`.
          dataReads()
          return value
        },
        get dataUpdatedAt() {
          return dataUpdatedAt()
        },
        status: "success",
        fetchStatus: "idle",
      }
      let runs = 0
      const seen = createMemo(() => {
        runs += 1
        return untrackedQueryData(query)
      })
      expect(seen()).toBe("first")
      expect(runs).toBe(1)

      // Touching the signal the getter reads must not re-enter the memo.
      setDataReads(1)
      flush()
      expect(runs).toBe(1)

      // New data arriving updates dataUpdatedAt — that is the trigger.
      value = "second"
      setDataUpdatedAt(2)
      flush()
      expect(seen()).toBe("second")
      expect(runs).toBe(2)
      dispose()
    })
  })

  it("returns undefined while there is no data", () => {
    expect(
      untrackedQueryData({
        data: undefined,
        dataUpdatedAt: 0,
        status: "pending",
        fetchStatus: "idle",
      })
    ).toBeUndefined()
  })
})

/**
 * Against a real QueryClient, the two cases the synthetic test above cannot
 * reach: two cache entries written in the same millisecond (one realtime event
 * writes every cached thread in one loop), and two writes to one entry in the
 * same millisecond. `dataUpdatedAt` is `Date.now()` at write time, so both
 * collide on it; the key read and the cache revision are what carry them.
 */
describe("untrackedQueryData against a QueryClient", () => {
  let queryClient: QueryClient
  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
  })
  afterEach(() => {
    queryClient.clear()
    vi.restoreAllMocks()
  })
  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  )

  it("follows a key switch between two entries that share dataUpdatedAt", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000)
    // Same-millisecond writes to both threads, before either is observed.
    queryClient.setQueryData(["thread", "A"], ["A1", "A2"])
    queryClient.setQueryData(["thread", "B"], ["B1"])
    expect(queryClient.getQueryState(["thread", "A"])?.dataUpdatedAt).toBe(
      queryClient.getQueryState(["thread", "B"])?.dataUpdatedAt
    )
    const [key, setKey] = createSignal("A")
    const { result } = renderHook(
      () => {
        const query = useQuery(() => ({
          queryKey: ["thread", key()],
          queryFn: async () => ["fetched"],
        }))
        // The documented contract: a consumer whose key can change reads the
        // key in the same scope as the helper.
        return createMemo(() => {
          void key()
          return query.isPending ? [] : (untrackedQueryData(query) ?? [])
        })
      },
      { wrapper }
    )
    await waitFor(() => expect(result()).toEqual(["A1", "A2"]))
    setKey("B")
    await waitFor(() => expect(result()).toEqual(["B1"]))
  })

  it("with useQueryCacheRevision, sees the second of two same-millisecond writes to one entry", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000)
    queryClient.setQueryData(["thread", "A"], ["A1"])
    const { result } = renderHook(
      () => {
        const query = useQuery(() => ({
          queryKey: ["thread", "A"],
          queryFn: async () => ["fetched"],
        }))
        const revision = useQueryCacheRevision(() => ["thread", "A"])
        return createMemo(() => {
          void revision()
          return query.isPending ? [] : (untrackedQueryData(query) ?? [])
        })
      },
      { wrapper }
    )
    await waitFor(() => expect(result()).toEqual(["A1"]))
    // Same dataUpdatedAt as the first write: only the cache event tells.
    queryClient.setQueryData(["thread", "A"], ["A1", "A2"])
    expect(queryClient.getQueryState(["thread", "A"])?.dataUpdatedAt).toBe(
      1_700_000_000_000
    )
    await waitFor(() => expect(result()).toEqual(["A1", "A2"]))
  })

  // DITTO-2802: query-core notifies every cache listener synchronously
  // between marking a query `fetching` and creating its retryer. A listener
  // that throws there (a pending key read throws NotReadyError even under
  // untrack) aborts that fetch, leaving the query fetching with no promise;
  // solid-query then refetches it on every recompute, which was the
  // space-switch stall. The unrelated query must still fetch normally.
  it("useQueryCacheRevision with a still-resolving key never fails another query's fetch", async () => {
    let release!: (value: number) => void
    const unrelatedOptions = {
      queryKey: ["unrelated"],
      queryFn: () => new Promise<number>((resolve) => (release = resolve)),
    }
    // Built before the listener exists, so only the fetch's own dispatch
    // (the one that runs before the retryer is created) reaches it.
    const unrelated = queryClient
      .getQueryCache()
      .build(queryClient, unrelatedOptions)
    let resolveScope!: (value: string) => void
    const { result } = renderHook(
      () => {
        const scope = createMemo(
          () => new Promise<string>((resolve) => (resolveScope = resolve))
        )
        return useQueryCacheRevision(() => ["thread", scope()])
      },
      { wrapper }
    )
    const fetched = queryClient.fetchQuery(unrelatedOptions)
    expect(unrelated.state.fetchStatus).toBe("fetching")
    // The fetch got as far as its retryer: there is a promise to wait on.
    expect(unrelated.promise).toBeDefined()
    release(1)
    await expect(fetched).resolves.toBe(1)
    expect(unrelated.state.status).toBe("success")

    // Once the key settles, the listener matches it again.
    resolveScope("A")
    await waitFor(() => {
      queryClient.setQueryData(["thread", "A"], ["A1"])
      expect(result()).toBeGreaterThan(0)
    })
  })

  it("useQueryCacheRevision ignores other keys and stops on cleanup", async () => {
    const { result, cleanup } = renderHook(
      () => useQueryCacheRevision(() => ["thread", "A"]),
      { wrapper }
    )
    expect(result()).toBe(0)
    queryClient.setQueryData(["thread", "B"], ["B1"])
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(result()).toBe(0)
    queryClient.setQueryData(["thread", "A"], ["A1"])
    await waitFor(() => expect(result()).toBeGreaterThan(0))
    const settled = result()
    cleanup()
    queryClient.setQueryData(["thread", "A"], ["A2"])
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(result()).toBe(settled)
  })
})

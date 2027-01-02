import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type InfiniteData,
  InfiniteQueryObserver,
  QueryClient,
} from "@tanstack/solid-query"
import {
  createReleaseScheduler,
  markViewportFill,
  retainHeadsOfUnwatchedFeeds,
  retainNewestPages,
} from "./conversationRetention"

interface Page {
  items: string[]
  nextCursor: string
}

const feed = (pageCount: number): InfiniteData<Page, string> => ({
  pages: Array.from({ length: pageCount }, (_, p) => ({
    items: [`pair-${p}`],
    nextCursor: p + 1 < 20 ? String(p + 1) : "",
  })),
  pageParams: Array.from({ length: pageCount }, (_, p) =>
    p === 0 ? "" : String(p)
  ),
})

const feedKey = (session: string) => ["conversations", "uid", "", session]
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

const clients: QueryClient[] = []
const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  for (const client of clients.splice(0)) client.clear()
})

/** A client whose feeds page by cursor, recording every cursor requested. */
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  clients.push(client)
  disposers.push(retainHeadsOfUnwatchedFeeds(client.getQueryCache()))
  const requested: string[] = []
  const observe = (session: string) => {
    const observer = new InfiniteQueryObserver<
      Page,
      Error,
      InfiniteData<Page, string>,
      string[],
      string
    >(client, {
      queryKey: feedKey(session),
      queryFn: async ({ pageParam }) => {
        requested.push(pageParam)
        const p = Number(pageParam || 0)
        return { items: [`pair-${p}`], nextCursor: String(p + 1) }
      },
      initialPageParam: "",
      getNextPageParam: (last) => last.nextCursor || undefined,
    })
    const unsubscribe = observer.subscribe(() => {})
    disposers.push(unsubscribe)
    return { observer, unsubscribe }
  }
  const pagesOf = (session: string) =>
    client.getQueryData<InfiniteData<Page, string>>(feedKey(session))?.pages
  return { client, requested, observe, pagesOf }
}

describe("retainHeadsOfUnwatchedFeeds", () => {
  it("bounds retained pages for an entire history of scheduled saves", async () => {
    const { client, pagesOf } = setup()
    client.setQueryData(feedKey("saved-only"), {
      ...feed(20),
      pages: feed(20).pages.map((page) => ({
        ...page,
        items: [{ agentSaved: true }],
      })),
    })
    await nextTask()
    expect(pagesOf("saved-only")).toHaveLength(6)
  })

  it.each([1, 2])(
    "retains the reply after a background write replaces the fill behind %i saves",
    async (count) => {
      const { client, pagesOf } = setup()
      const saved = () => ({
        ...feed(4),
        pages: [
          {
            items: Array.from({ length: count }, () => ({ agentSaved: true })),
            nextCursor: "1",
          },
          ...feed(4).pages.slice(1),
        ],
      })
      client.setQueryData(feedKey("a"), saved())
      client.setQueryData(feedKey("multi"), {
        ...saved(),
        pages: [
          saved().pages[0],
          { ...saved().pages[0], nextCursor: "2" },
          ...feed(4).pages.slice(2),
        ],
      })
      client.setQueryData(feedKey("main"), saved())
      await nextTask()
      expect(pagesOf("a")).toHaveLength(2)
      expect(pagesOf("multi")).toHaveLength(3)
      expect(pagesOf("main")).toHaveLength(1)
      client.setQueryData(feedKey("a"), {
        ...saved(),
        pages: [
          saved().pages[0],
          { items: ["replacement"], nextCursor: "2" },
          ...feed(4).pages.slice(2),
        ],
      })
      await nextTask()
      expect(pagesOf("a")?.[1].items).toEqual(["replacement"])
      expect(pagesOf("a")).toHaveLength(2)
    }
  )

  it("keeps the head page once a feed's last observer leaves", async () => {
    const { client, observe, pagesOf } = setup()
    client.setQueryData(feedKey("a"), feed(9), { updatedAt: 1234 })
    const { unsubscribe } = observe("a")
    await nextTask()
    expect(pagesOf("a")).toHaveLength(9)

    unsubscribe()
    await nextTask()
    expect(pagesOf("a")?.map((page) => page.items)).toEqual([["pair-0"]])
    expect(
      client.getQueryData<InfiniteData<Page, string>>(feedKey("a"))?.pageParams
    ).toEqual([""])
  })

  it("keeps one fill page and its cursor with a compact agent head", async () => {
    const { client, observe, pagesOf } = setup()
    const data = feed(9)
    markViewportFill(data.pages[1])
    client.setQueryData(feedKey("a"), data)
    const { unsubscribe } = observe("a")
    unsubscribe()
    await nextTask()
    expect(pagesOf("a")).toEqual(data.pages.slice(0, 2))
    expect(
      client.getQueryData<InfiniteData<Page, string>>(feedKey("a"))?.pageParams
    ).toEqual(["", "1"])
  })

  // A socket frame marks an unwatched feed invalidated; releasing its pages
  // must not make it look fresh, or reopening it would skip the refetch.
  it("keeps the feed's freshness: dataUpdatedAt and invalidation", async () => {
    const { client, observe } = setup()
    client.setQueryData(feedKey("a"), feed(6), { updatedAt: 1234 })
    const { unsubscribe } = observe("a")
    await nextTask()
    await client.invalidateQueries({
      queryKey: feedKey("a"),
      refetchType: "none",
    })
    unsubscribe()
    await nextTask()
    const state = client.getQueryCache().find({ queryKey: feedKey("a") })!.state
    expect((state.data as InfiniteData<Page>).pages).toHaveLength(1)
    expect(state.dataUpdatedAt).toBe(1234)
    expect(state.isInvalidated).toBe(true)
  })

  it("leaves a feed alone while anything still observes it", async () => {
    const { client, observe, pagesOf } = setup()
    client.setQueryData(feedKey("a"), feed(5))
    const first = observe("a")
    observe("a")
    await nextTask()
    first.unsubscribe()
    await nextTask()
    expect(pagesOf("a")).toHaveLength(5)
  })

  it("releases pages that land after the reader left", async () => {
    const { client, pagesOf } = setup()
    client.setQueryData(feedKey("a"), feed(1))
    // A background write (a stream finishing in a thread no longer shown).
    client.setQueryData(feedKey("a"), feed(4))
    await nextTask()
    expect(pagesOf("a")).toHaveLength(1)
  })

  it("releases pages once a fetch that blocked the trim fails", async () => {
    const { client, pagesOf } = setup()
    client.setQueryData(feedKey("a"), feed(6))
    let fail!: () => void
    // Starts in the same task, so the trim scheduled by the write above runs
    // while this fetch is in flight and must leave the busy query alone.
    const fetching = client
      .fetchInfiniteQuery({
        queryKey: feedKey("a"),
        queryFn: () =>
          new Promise<Page>((_, reject) => {
            fail = () => reject(new Error("offline"))
          }),
        initialPageParam: "",
        getNextPageParam: (last: Page) => last.nextCursor || undefined,
        staleTime: 0,
      })
      .catch(() => undefined)
    await nextTask()
    expect(pagesOf("a")).toHaveLength(6)
    fail()
    await fetching
    await nextTask()
    expect(pagesOf("a")).toHaveLength(1)
  })

  it("does not touch other infinite queries", async () => {
    const { client } = setup()
    client.setQueryData(["threads", "uid"], feed(4))
    const unsubscribe = new InfiniteQueryObserver(client, {
      queryKey: ["threads", "uid"],
      queryFn: async () => ({ items: [], nextCursor: "" }),
      initialPageParam: "",
      getNextPageParam: () => undefined,
    }).subscribe(() => {})
    unsubscribe()
    await nextTask()
    expect(
      client.getQueryData<InfiniteData<Page>>(["threads", "uid"])?.pages
    ).toHaveLength(4)
  })

  // The bug maxPages once caused: evicting the head left refetches starting
  // from an old cursor. Releasing the tail keeps the chain from the head.
  it("continues from the kept head's cursor after a release", async () => {
    const { client, requested, observe, pagesOf } = setup()
    client.setQueryData(feedKey("a"), feed(8))
    observe("a").unsubscribe()
    await nextTask()
    expect(pagesOf("a")).toHaveLength(1)

    const { observer } = observe("a")
    await observer.fetchNextPage()
    expect(requested).toEqual(["1"])
    expect(pagesOf("a")?.map((page) => page.items[0])).toEqual([
      "pair-0",
      "pair-1",
    ])
    await observer.refetch()
    expect(requested.slice(1)).toEqual(["", "1"])
  })

  it("releases pages once a fetch that blocked the trim is cancelled with revert", async () => {
    const { client, pagesOf } = setup()
    client.setQueryData(feedKey("a"), feed(6))
    // Start a fetch that never resolves on its own; cancelQueries reverts fetchStatus to idle.
    const fetching = client
      .fetchInfiniteQuery({
        queryKey: feedKey("a"),
        queryFn: () => new Promise<Page>(() => {}),
        initialPageParam: "",
        getNextPageParam: (last: Page) => last.nextCursor || undefined,
        staleTime: 0,
      })
      .catch(() => undefined)
    await nextTask()
    expect(pagesOf("a")).toHaveLength(6)
    await client.cancelQueries({ queryKey: feedKey("a") })
    await fetching
    await nextTask()
    expect(pagesOf("a")).toHaveLength(1)
  })

  it("does not mutate a removed query when its pending trim timer fires", async () => {
    const { client, observe } = setup()
    client.setQueryData(feedKey("a"), feed(6))
    const query = client.getQueryCache().find({ queryKey: feedKey("a") })!
    const setStateSpy = vi.spyOn(query, "setState")
    const { unsubscribe } = observe("a")
    unsubscribe()
    client.removeQueries({ queryKey: feedKey("a") })
    await nextTask()
    expect(setStateSpy).not.toHaveBeenCalled()
  })
})

describe("retainNewestPages", () => {
  it("never drops the head page or misaligns cursors", () => {
    const { client } = setup()
    client.setQueryData(feedKey("a"), feed(6))
    const query = client.getQueryCache().find({ queryKey: feedKey("a") })!
    expect(retainNewestPages(query, 2)).toBe(true)
    const data = query.state.data as InfiniteData<Page, string>
    expect(data.pages.map((page) => page.items[0])).toEqual([
      "pair-0",
      "pair-1",
    ])
    expect(data.pageParams).toEqual(["", "1"])
    expect(retainNewestPages(query, 2)).toBe(false)
  })

  it("waits for a fetch in flight instead of racing it", async () => {
    const { client } = setup()
    client.setQueryData(feedKey("a"), feed(6))
    const query = client.getQueryCache().find({ queryKey: feedKey("a") })!
    let release!: () => void
    const fetching = client.fetchInfiniteQuery({
      queryKey: feedKey("a"),
      queryFn: () =>
        new Promise<Page>((resolve) => {
          release = () => resolve({ items: ["fresh"], nextCursor: "" })
        }),
      initialPageParam: "",
      getNextPageParam: (last: Page) => last.nextCursor || undefined,
      staleTime: 0,
    })
    await Promise.resolve()
    expect(query.state.fetchStatus).toBe("fetching")
    expect(retainNewestPages(query, 1)).toBe(false)
    release()
    await fetching
  })
})

describe("createReleaseScheduler", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("keeps a blocked release and runs it again once unblocked", () => {
    vi.useFakeTimers()
    const scheduler = createReleaseScheduler(100)
    const outcomes: ("done" | "busy")[] = ["busy", "busy", "done"]
    const attempt = vi.fn(() => outcomes.shift() ?? "done")
    scheduler.schedule(attempt)
    expect(attempt).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(attempt).toHaveBeenCalledTimes(1)
    // No polling: a blocked release waits for the blocker to clear.
    vi.advanceTimersByTime(60_000)
    expect(attempt).toHaveBeenCalledTimes(1)
    scheduler.unblocked()
    vi.advanceTimersByTime(100)
    expect(attempt).toHaveBeenCalledTimes(2)
    scheduler.unblocked()
    vi.advanceTimersByTime(100)
    expect(attempt).toHaveBeenCalledTimes(3)
    // Done: nothing is kept, so a later unblock does nothing.
    scheduler.unblocked()
    vi.advanceTimersByTime(10_000)
    expect(attempt).toHaveBeenCalledTimes(3)
  })

  it("does nothing on unblock with no release waiting", () => {
    vi.useFakeTimers()
    const scheduler = createReleaseScheduler(100)
    const attempt = vi.fn(() => "done" as const)
    scheduler.unblocked()
    vi.advanceTimersByTime(10_000)
    scheduler.schedule(attempt)
    // An unblock while the first attempt is still pending does not add one.
    scheduler.unblocked()
    vi.advanceTimersByTime(10_000)
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it("drops a pending or kept release when replaced or cancelled", () => {
    vi.useFakeTimers()
    const scheduler = createReleaseScheduler(100)
    const first = vi.fn(() => "busy" as const)
    const second = vi.fn(() => "busy" as const)
    scheduler.schedule(first)
    scheduler.schedule(second)
    vi.advanceTimersByTime(100)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    scheduler.cancel()
    scheduler.unblocked()
    vi.advanceTimersByTime(10_000)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it("does not restore a stale blocked attempt if attempt calls cancel() reentrantly", () => {
    vi.useFakeTimers()
    const scheduler = createReleaseScheduler(100)
    const attempt = vi.fn(() => {
      scheduler.cancel()
      return "busy" as const
    })
    scheduler.schedule(attempt)
    vi.advanceTimersByTime(100)
    expect(attempt).toHaveBeenCalledTimes(1)
    scheduler.unblocked()
    vi.advanceTimersByTime(10_000)
    expect(attempt).toHaveBeenCalledTimes(1)
  })
})

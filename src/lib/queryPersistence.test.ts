import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  dehydrate,
  type InfiniteData,
  QueryClient,
} from "@tanstack/solid-query"
import type { PersistedClient } from "@tanstack/solid-query-persist-client"
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from "@tanstack/query-persist-client-core"
import type { ConversationInfiniteData } from "./conversationCacheUpdates"
import { nextConversationPageParam } from "./conversationRefresh"
import {
  boundPersistedClient,
  estimatePersistedChars,
  PERSISTED_CACHE_MAX_CHARS,
  PERSISTED_QUERY_MAX_CHARS,
} from "./queryPersistence"

interface Row {
  id: string
  timestamp: string
  prompt: string
  response: string
}
interface Page {
  items: Row[]
  nextCursor: string
}

const row = (n: number, bodyChars = 400): Row => ({
  id: `pair-${n}`,
  timestamp: new Date(Date.UTC(2026, 10, 13, 16, 0, 0) - n * 60_000)
    .toISOString()
    .replace(".000Z", "Z"),
  prompt: `prompt ${n} ` + "p".repeat(bodyChars),
  response: `response ${n} ` + "r".repeat(bodyChars),
})

/** `pageCount` five-row pages, newest first, as the v2 feed returns them. */
function feed(pageCount: number, bodyChars = 400): InfiniteData<Page> {
  const pages = Array.from({ length: pageCount }, (_, p) => ({
    items: Array.from({ length: 5 }, (_, i) => row(p * 5 + i, bodyChars)),
    nextCursor: `cursor-${p + 1}`,
  }))
  return {
    pages,
    pageParams: pages.map((_, p) => (p === 0 ? "" : `cursor-${p}`)),
  }
}

const conversationKey = (session: string) =>
  ["conversations", "uid-1", "", session] as const

let savedIndexedDB: IDBFactory | undefined
function installFakeIndexedDB() {
  const fakeIdb = require("fake-indexeddb")
  const FDBKeyRange = require("fake-indexeddb/lib/FDBKeyRange")
  savedIndexedDB = globalThis.indexedDB
  globalThis.indexedDB = fakeIdb.default ?? fakeIdb
  globalThis.IDBKeyRange = FDBKeyRange.default ?? FDBKeyRange
}
function uninstallFakeIndexedDB() {
  if (savedIndexedDB) globalThis.indexedDB = savedIndexedDB
  // @ts-expect-error - cleaning up global
  else delete globalThis.indexedDB
  // @ts-expect-error - cleaning up global
  delete globalThis.IDBKeyRange
  savedIndexedDB = undefined
}

/** The app's real persister and options, backed by a fresh fake IndexedDB. */
async function appPersistence() {
  vi.resetModules()
  const { persistOptions } = await import("./queryClient")
  return persistOptions
}

const clients: QueryClient[] = []
const client = () => {
  const created = new QueryClient()
  clients.push(created)
  return created
}

describe("persisted conversation feeds (DITTO-2802)", () => {
  beforeEach(installFakeIndexedDB)
  afterEach(() => {
    for (const created of clients.splice(0)) created.clear()
    uninstallFakeIndexedDB()
  })

  // Through the app's own persister: dehydrate → serialize → IndexedDB. Before
  // this, a session scrolled nine pages back wrote all nine on every save.
  it("writes only the head page of a feed scrolled far back", async () => {
    const persistOptions = await appPersistence()
    const source = client()
    const history = feed(9)
    source.setQueryData(conversationKey("thread-1"), history)
    source.setQueryData(["user", "uid-1"], { name: "kept as is" })

    await persistQueryClientSave({ ...persistOptions, queryClient: source })
    const written = await persistOptions.persister.restoreClient()

    const queries = written!.clientState.queries
    const stored = queries.find((q) => q.queryKey[0] === "conversations")!.state
      .data as InfiniteData<Page>
    expect(stored.pages).toEqual([history.pages[0]])
    expect(stored.pageParams).toEqual([""])
    expect(queries.find((q) => q.queryKey[0] === "user")!.state.data).toEqual({
      name: "kept as is",
    })
    // The live cache is untouched: trimming is a property of the snapshot.
    expect(
      source.getQueryData<InfiniteData<Page>>(conversationKey("thread-1"))!
        .pages
    ).toHaveLength(9)
  })

  it("restores a head page that pages back from its own cursor", async () => {
    const persistOptions = await appPersistence()
    const source = client()
    const history = feed(9)
    source.setQueryData(conversationKey("thread-1"), history)
    await persistQueryClientSave({ ...persistOptions, queryClient: source })

    const restored = client()
    await persistQueryClientRestore({
      ...persistOptions,
      queryClient: restored,
    })
    // Timestamps come back from JSON as strings, as in any restored cache.
    const data = restored.getQueryData<ConversationInfiniteData>(
      conversationKey("thread-1")
    )!
    expect(data.pages).toEqual([history.pages[0]])
    // The app's getNextPageParam: a one-page feed continues with the head
    // page's plain cursor, never a refresh boundary from a dropped page.
    expect(nextConversationPageParam(data.pages[0], data.pages, data)).toBe(
      "cursor-1"
    )
  })

  // Pre-v7 snapshots can hold whole histories; they must not be restored.
  it("discards a v6 snapshot instead of restoring its history", async () => {
    const persistOptions = await appPersistence()
    const old = client()
    old.setQueryData(conversationKey("thread-1"), feed(9))
    const restoreClient = vi.fn().mockResolvedValue({
      timestamp: Date.now(),
      buster: "v6",
      clientState: dehydrate(old),
    })
    const removeClient = vi.fn()
    const restored = client()
    await persistQueryClientRestore({
      ...persistOptions,
      queryClient: restored,
      persister: { persistClient: vi.fn(), restoreClient, removeClient },
    })
    expect(restored.getQueryCache().getAll()).toHaveLength(0)
    expect(removeClient).toHaveBeenCalledOnce()
  })
})

describe("boundPersistedClient", () => {
  afterEach(() => {
    for (const created of clients.splice(0)) created.clear()
  })

  const snapshot = (source: QueryClient): PersistedClient => ({
    timestamp: Date.now(),
    buster: "test",
    clientState: dehydrate(source),
  })
  const keptKeys = (bounded: PersistedClient) =>
    bounded.clientState.queries.map((q) => q.queryKey.join("/"))

  it("leaves out a head page larger than the per-query bound", () => {
    const source = client()
    // One giant turn on the head page, as a Router session can have.
    source.setQueryData(
      conversationKey("giant"),
      feed(1, PERSISTED_QUERY_MAX_CHARS)
    )
    source.setQueryData(conversationKey("small"), feed(3))
    const bounded = boundPersistedClient(snapshot(source))
    expect(keptKeys(bounded)).toEqual(["conversations/uid-1//small"])
  })

  it("keeps the shell's queries and the newest feeds within the total", () => {
    const source = client()
    source.setQueryData(["user", "uid-1"], { name: "shell" })
    // ~200k-char head pages: ten of them do not fit in the total bound.
    const feeds = 20
    for (let i = 0; i < feeds; i++)
      source.setQueryData(conversationKey(`t${i}`), feed(2, 20_000), {
        updatedAt: Date.UTC(2026, 10, 13, 16, i),
      })
    const bounded = boundPersistedClient(snapshot(source))
    const kept = keptKeys(bounded)
    const written = JSON.stringify(bounded).length

    expect(kept).toContain("user/uid-1")
    expect(kept.length).toBeGreaterThan(1)
    expect(kept.length).toBeLessThan(feeds + 1)
    // Newest first: whichever feeds are kept are the most recent ones.
    const keptFeeds = kept
      .filter((key) => key.startsWith("conversations"))
      .map((key) => Number(key.split("/t")[1]))
    expect(Math.min(...keptFeeds)).toBe(feeds - keptFeeds.length)
    expect(written).toBeLessThanOrEqual(PERSISTED_CACHE_MAX_CHARS)
  })

  it("leaves other infinite queries' pages alone", () => {
    const source = client()
    source.setQueryData(["threads", "uid-1"], feed(4))
    const bounded = boundPersistedClient(snapshot(source))
    const data = bounded.clientState.queries[0].state.data as InfiniteData<Page>
    expect(data.pages).toHaveLength(4)
  })
})

describe("estimatePersistedChars", () => {
  it("tracks the serialized length of feed data", () => {
    const data = feed(3)
    const actual = JSON.stringify(data).length
    const estimate = estimatePersistedChars(data)
    expect(estimate).toBeGreaterThanOrEqual(actual * 0.9)
    expect(estimate).toBeLessThanOrEqual(actual * 1.1)
  })

  it("stops walking soon after the per-query bound", () => {
    const parts = Array.from({ length: 40_000 }, (_, i) => ({
      id: `part-${i}`,
      body: "x".repeat(200),
    }))
    const actual = JSON.stringify(parts).length
    expect(actual).toBeGreaterThan(PERSISTED_QUERY_MAX_CHARS * 10)
    const estimate = estimatePersistedChars(parts)
    expect(estimate).toBeGreaterThan(PERSISTED_QUERY_MAX_CHARS)
    expect(estimate).toBeLessThan(PERSISTED_QUERY_MAX_CHARS + 1024)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Module-level state helpers
// ============================================================================
// queryClient.ts has module-scoped mutable state (dbUnavailable, dbChecked,
// dbPromise). We use vi.resetModules() + dynamic import to get a fresh
// module instance so each test group starts from a clean slate.

// ============================================================================
// Capture the storage adapter passed to createAsyncStoragePersister
// ============================================================================
// The IndexedDB storage adapter is internal to queryClient.ts. We mock
// createAsyncStoragePersister to capture the `storage` option so we can
// test the adapter directly, bypassing TanStack's throttle layer.

interface AsyncStorage {
  getItem: (key: string) => Promise<string | null>
  setItem: (key: string, value: string) => Promise<void>
  removeItem: (key: string) => Promise<void>
}

const restoreSnapshot = vi.fn()
let capturedStorage: AsyncStorage | null = null
let capturedKey: string | null = null

vi.mock("@tanstack/query-async-storage-persister", () => ({
  createAsyncStoragePersister: (opts: {
    storage: AsyncStorage
    key: string
  }) => {
    capturedStorage = opts.storage
    capturedKey = opts.key
    return {
      persistClient: vi.fn(),
      restoreClient: restoreSnapshot,
      removeClient: vi.fn(),
    }
  },
}))

/**
 * Dynamically import a fresh copy of queryClient.ts (resets internal state).
 */
async function freshImport() {
  capturedStorage = null
  capturedKey = null
  vi.resetModules()
  return import("./queryClient")
}

// ============================================================================
// Fake IndexedDB
// ============================================================================

let savedIndexedDB: IDBFactory | undefined

function installFakeIndexedDB() {
  const fakeIdb = require("fake-indexeddb")
  const FDBKeyRange = require("fake-indexeddb/lib/FDBKeyRange")

  savedIndexedDB = globalThis.indexedDB
  globalThis.indexedDB = fakeIdb.default ?? fakeIdb
  globalThis.IDBKeyRange = FDBKeyRange.default ?? FDBKeyRange
}

function uninstallFakeIndexedDB() {
  if (savedIndexedDB) {
    globalThis.indexedDB = savedIndexedDB
  } else {
    // @ts-expect-error - cleaning up global
    delete globalThis.indexedDB
  }
  // @ts-expect-error - cleaning up global
  delete globalThis.IDBKeyRange
  savedIndexedDB = undefined
}

// ============================================================================
// Tests: QueryClient configuration
// ============================================================================

describe("queryClient", () => {
  beforeEach(() => {
    installFakeIndexedDB()
  })

  afterEach(() => {
    uninstallFakeIndexedDB()
  })

  it("exports a QueryClient instance", async () => {
    const { queryClient } = await freshImport()
    expect(queryClient).toBeDefined()
    expect(typeof queryClient.getDefaultOptions).toBe("function")
  })

  it("has a positive staleTime", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.staleTime).toBeGreaterThan(0)
  })

  it("has a positive gcTime", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.gcTime).toBeGreaterThan(0)
  })

  it("disables refetchOnWindowFocus", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false)
  })

  it("retries transient errors once and skips terminal 4xx errors", async () => {
    const { queryClient } = await freshImport()
    const { DittoHTTPError } = await import("@/types/errors")
    const defaults = queryClient.getDefaultOptions()
    const retry = defaults.queries?.retry
    expect(typeof retry).toBe("function")
    if (typeof retry !== "function") return
    expect(retry(0, new Error("network blip"))).toBe(true)
    expect(retry(1, new Error("network blip"))).toBe(false)
    expect(retry(0, new DittoHTTPError(503, "HTTP 503: Unavailable"))).toBe(
      true
    )
    expect(retry(0, new DittoHTTPError(404, "HTTP 404: Not Found"))).toBe(false)
    expect(
      retry(0, new DittoHTTPError(402, "HTTP 402: Payment Required"))
    ).toBe(false)
    expect(retry(0, new DittoHTTPError(403, "HTTP 403: Forbidden"))).toBe(false)
    expect(retry(0, new DittoHTTPError(422, "HTTP 422: Invalid"))).toBe(false)
    expect(retry(0, new DittoHTTPError(401, "HTTP 401: Unauthorized"))).toBe(
      true
    )
  })

  it("disables index-based structuralSharing so Solid projections never alias sibling arrays", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.structuralSharing).toBe(false)
  })
})

// ============================================================================
// Tests: persistOptions configuration
// ============================================================================

describe("persistOptions", () => {
  beforeEach(() => {
    installFakeIndexedDB()
  })

  afterEach(() => {
    uninstallFakeIndexedDB()
  })

  it("has a positive maxAge", async () => {
    const { persistOptions } = await freshImport()
    expect(persistOptions.maxAge).toBeGreaterThan(0)
  })

  it("has a non-empty cache buster string", async () => {
    const { persistOptions } = await freshImport()
    expect(persistOptions.buster).toBeTruthy()
  })

  it("includes a persister", async () => {
    const { persistOptions } = await freshImport()
    expect(persistOptions.persister).toBeDefined()
  })

  it("does not persist OAuth account choices or grant handles", async () => {
    const { persistOptions } = await freshImport()
    const { QueryClient, dehydrate } = await import("@tanstack/solid-query")
    const client = new QueryClient()
    try {
      client.setQueryData(["oauth-consent-context", "client", "uid"], {
        connectorChoices: [{ label: "Owner" }],
      })
      client.setQueryData(["oauthGrants", "uid"], {
        grants: [{ connectorAccounts: [{ id: "private" }] }],
      })
      expect(
        dehydrate(client, persistOptions.dehydrateOptions).queries
      ).toEqual([])
    } finally {
      client.clear()
    }
  })

  // DITTO-4252: the snapshot is kept for as long as the app is used daily, so
  // a page of "Last 30 days" could come back well after those 30 days.
  it("does not persist receipts, which are read for a range ending today", async () => {
    const { persistOptions } = await freshImport()
    const { QueryClient, dehydrate } = await import("@tanstack/solid-query")
    const { receiptsPageKey } = await import("@/hooks/useReceiptsPage")
    const client = new QueryClient()
    try {
      client.setQueryData(
        receiptsPageKey(
          {
            leg: "",
            app: "",
            days: 30,
            page: 0,
            pageSize: 25,
            anchor: { offset: 0 },
          },
          "uid"
        ),
        { receipts: [{ id: 1 }] }
      )
      expect(
        dehydrate(client, persistOptions.dehydrateOptions).queries
      ).toEqual([])
    } finally {
      client.clear()
    }
  })

  // The persister re-serializes the whole cache after every cache event, so a
  // multi-megabyte recipe run or tool catalog made every polling tick a long
  // main-thread task. Those roots stay in memory but never reach IndexedDB.
  it("does not persist the oversized recipe and tool-catalog roots", async () => {
    const { persistOptions } = await freshImport()
    const { QueryClient, dehydrate } = await import("@tanstack/solid-query")
    const client = new QueryClient()
    try {
      client.setQueryData(["recipe-run", "run-1", "uid"], { big: "run" })
      client.setQueryData(["recipe-runs", "recipe-1", "uid"], { big: "runs" })
      client.setQueryData(["automation-tools", "uid"], { big: "tools" })
      client.setQueryData(["composio-apps", "uid", "", "", "", false], {
        pages: [{ apps: [], total: 1679, categories: [] }],
        pageParams: [""],
      })
      client.setQueryData(["openRouterModels"], { big: "models" })
      client.setQueryData(["modelsV5"], { big: "v5-models" })
      client.setQueryData(["agent-artifacts", "uid"], { big: "artifacts" })
      client.setQueryData(["page-link-preview", "uid"], { source: "private" })
      client.setQueryData(["public-space", "handle"], { title: "Space" })
      client.setQueryData(["public-space-graph", "origin", "handle"], {
        nodes: [],
      })
      client.setQueryData(["memory-search", "uid"], { big: "search" })
      client.setQueryData(["memory-graph", "uid"], { big: "graph" })
      client.setQueryData(["memory-facts", "uid"], { big: "facts" })
      client.setQueryData(["agentDraft", 0, "uid", "main", "", "uid"], {
        prompt: "mirrored in localStorage",
      })
      client.setQueryData(["personality", "uid"], { kept: "personality" })
      client.setQueryData(["conversations", "uid", ""], { kept: true })
      const persisted = dehydrate(client, persistOptions.dehydrateOptions)
      expect(persisted.queries.map((q) => q.queryKey[0])).toEqual([
        "personality",
        "conversations",
      ])
    } finally {
      client.clear()
    }
  })

  it("persists agentDraft in IndexedDB when localStorage is unavailable", async () => {
    const { persistOptions } = await freshImport()
    const { QueryClient, dehydrate } = await import("@tanstack/solid-query")
    const client = new QueryClient()
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage"
    )
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage blocked", "SecurityError")
      },
    })
    try {
      client.setQueryData(["agentDraft", 0, "uid", "main", "", "uid"], {
        prompt: "fallback when localStorage is blocked",
      })
      const persisted = dehydrate(client, persistOptions.dehydrateOptions)
      expect(persisted.queries.map((q) => q.queryKey[0])).toEqual([
        "agentDraft",
      ])
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, "localStorage", originalDescriptor)
      }
      client.clear()
    }
  })

  // A mutation made offline is PAUSED, and TanStack's default dehydration
  // persists paused mutations — variables included — so a vault passphrase,
  // recovery code or secret value typed while offline would be written to
  // IndexedDB in plaintext for up to maxAge. Nothing registers mutation
  // defaults, so a restored mutation could never resume anyway.
  it("never persists a paused mutation's variables", async () => {
    const { persistOptions } = await freshImport()
    const { QueryClient, dehydrate, onlineManager } =
      await import("@tanstack/solid-query")
    const client = new QueryClient()
    onlineManager.setOnline(false)
    try {
      const mutation = client.getMutationCache().build(client, {
        mutationFn: async (v: string) => v,
      })
      void mutation.execute("synthetic vault passphrase")
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mutation.state.isPaused).toBe(true)
      const persisted = dehydrate(client, persistOptions.dehydrateOptions)
      expect(JSON.stringify(persisted)).not.toContain(
        "synthetic vault passphrase"
      )
    } finally {
      onlineManager.setOnline(true)
      client.clear()
    }
  })

  it("discards legacy snapshots containing paused plaintext mutations", async () => {
    const { persistOptions } = await freshImport()
    const { QueryClient, dehydrate, onlineManager } =
      await import("@tanstack/solid-query")
    const { persistQueryClientRestore } =
      await import("@tanstack/query-persist-client-core")
    const oldClient = new QueryClient()
    const restoredClient = new QueryClient()
    onlineManager.setOnline(false)
    try {
      const mutation = oldClient.getMutationCache().build(oldClient, {
        mutationFn: async (value: string) => value,
      })
      void mutation.execute("synthetic legacy passphrase")
      await new Promise((resolve) => setTimeout(resolve, 0))
      const legacy = {
        timestamp: Date.now(),
        buster: "v5",
        clientState: dehydrate(oldClient),
      }
      expect(JSON.stringify(legacy)).toContain("synthetic legacy passphrase")
      const storage = {
        persistClient: vi.fn(),
        restoreClient: vi.fn().mockResolvedValue(legacy),
        removeClient: vi.fn(),
      }
      await persistQueryClientRestore({
        ...persistOptions,
        queryClient: restoredClient,
        persister: storage,
      })
      expect(restoredClient.getMutationCache().getAll()).toHaveLength(0)
      expect(storage.removeClient).toHaveBeenCalledOnce()
    } finally {
      onlineManager.setOnline(true)
      oldClient.clear()
      restoredClient.clear()
    }
  })

  it("does not restore entries stored without their account", async () => {
    const { persister } = await freshImport()
    const { dehydrate, QueryClient } = await import("@tanstack/solid-query")
    const client = new QueryClient()
    const owned = [
      ["agent-projects", "main", "", "uid"],
      ["agent-projects", "main", "uid", "", ""],
      ["memory-count", "", "uid"],
    ]
    for (const key of [
      ["agent-projects", "main", ""],
      ["memory-count", ""],
      ...owned,
    ])
      client.setQueryData(key, { synthetic: true })
    restoreSnapshot.mockResolvedValueOnce({ clientState: dehydrate(client) })
    const restored = await persister.restoreClient()
    expect(restored?.clientState.queries.map((q) => q.queryKey)).toEqual(owned)
    client.clear()
  })

  it("never persists chat queues", async () => {
    const { shouldPersistQuery } = await freshImport()
    const { QueryClient } = await import("@tanstack/solid-query")
    const client = new QueryClient()
    const queryKey = ["chatQueue", "user-a", "", "main"]
    client.setQueryData(queryKey, { items: [{ content: "private prompt" }] })
    expect(shouldPersistQuery(client.getQueryCache().find({ queryKey })!)).toBe(
      false
    )
    client.clear()
  })

  it("forgets one account's queries and keeps the other's", async () => {
    const { forgetAccountQueries, persister, queryClient } = await freshImport()
    const keys = [
      ["chatQueue", "user-a", "", "main"],
      ["sessions", "", "user-a"],
      ["agents", { uid: "user-a" }],
      ["chatQueue", "user-b", "", "main"],
      ["models"],
    ]
    for (const key of keys) queryClient.setQueryData(key, {})
    forgetAccountQueries("")
    expect(queryClient.getQueryCache().getAll()).toHaveLength(5)
    const saved = vi.spyOn(persister, "removeClient")
    forgetAccountQueries("user-a")
    // The app may close before the next throttled save.
    expect(saved).toHaveBeenCalledOnce()
    expect(
      queryClient
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey)
    ).toEqual(keys.slice(3))
    queryClient.clear()
  })

  it("persister key includes the active API base", async () => {
    await freshImport()
    expect(capturedKey).toBe("ditto-solid-query:http-localhost-3400")
  })
})

// ============================================================================
// Tests: persister creation
// ============================================================================

describe("persister", () => {
  beforeEach(() => {
    installFakeIndexedDB()
  })

  afterEach(() => {
    uninstallFakeIndexedDB()
  })

  it("excludes Sovereign metadata, chat queues and the shared agents on both startup and save", async () => {
    const { persister, persistOptions } = await freshImport()
    const { QueryClient, dehydrate } = await import("@tanstack/solid-query")
    const client = new QueryClient()
    try {
      for (const root of [
        "sovereignStatus",
        "sovereignRoster",
        "sovereignLocalDevice",
        // A stored "pending" would offer a call again that may have run.
        "tool-approval",
        "toolApprovals",
        "composio-action-proposal",
        "sharedAgentsWithMe",
        // Another account on this device may have left these.
        "chatQueue",
        "personality",
      ]) {
        client.setQueryData([root, "uid"], { synthetic: true })
      }
      restoreSnapshot.mockResolvedValueOnce({ clientState: dehydrate(client) })
      const restored = await persister.restoreClient()
      expect(
        restored?.clientState.queries.map((query) => query.queryKey[0])
      ).toEqual(["personality"])
      expect(
        dehydrate(client, persistOptions.dehydrateOptions).queries.map(
          (query) => query.queryKey[0]
        )
      ).toEqual(["personality"])
    } finally {
      client.clear()
    }
  })

  it.each([
    ["without the agent", { agents: [] }],
    [
      "from before its owner's account answered",
      { agents: [{ id: "agent", ownerAccountAnswers: false }] },
    ],
  ])("never brings back a shared agents list %s", async (_, list) => {
    const { persister } = await freshImport()
    const { QueryClient, dehydrate, hydrate } =
      await import("@tanstack/solid-query")
    const saved = new QueryClient()
    const restored = new QueryClient()
    const key = ["sharedAgentsWithMe", "uid", "uid"]
    try {
      saved.setQueryData(key, list)
      restoreSnapshot.mockResolvedValueOnce({ clientState: dehydrate(saved) })
      hydrate(restored, (await persister.restoreClient())?.clientState)
      // Nothing to show, so the first answer comes from the server.
      expect(restored.getQueryState(key)).toBeUndefined()
    } finally {
      saved.clear()
      restored.clear()
    }
  })

  it("exports a persister object", async () => {
    const { persister } = await freshImport()
    expect(persister).toBeDefined()
  })

  it("passes a storage adapter with getItem, setItem, removeItem", async () => {
    await freshImport()
    expect(capturedStorage).toBeDefined()
    expect(typeof capturedStorage!.getItem).toBe("function")
    expect(typeof capturedStorage!.setItem).toBe("function")
    expect(typeof capturedStorage!.removeItem).toBe("function")
  })
})

// ============================================================================
// Tests: IndexedDB storage adapter (captured from persister creation)
// ============================================================================

describe("IndexedDB storage adapter", () => {
  describe("when IndexedDB is available", () => {
    beforeEach(() => {
      installFakeIndexedDB()
    })

    afterEach(() => {
      uninstallFakeIndexedDB()
    })

    it("getItem returns null when key does not exist", async () => {
      await freshImport()

      const result = await capturedStorage!.getItem("nonexistent")
      expect(result).toBeNull()
    })

    it("setItem stores and getItem retrieves the value", async () => {
      await freshImport()

      await capturedStorage!.setItem("test-key", '{"data":"hello"}')
      const result = await capturedStorage!.getItem("test-key")
      expect(result).toBe('{"data":"hello"}')
    })

    it("setItem overwrites existing value", async () => {
      await freshImport()

      await capturedStorage!.setItem("key", "first")
      await capturedStorage!.setItem("key", "second")
      const result = await capturedStorage!.getItem("key")
      expect(result).toBe("second")
    })

    it("removeItem deletes stored value", async () => {
      await freshImport()

      await capturedStorage!.setItem("key", "value")
      await capturedStorage!.removeItem("key")
      const result = await capturedStorage!.getItem("key")
      expect(result).toBeNull()
    })

    it("removeItem on nonexistent key does not throw", async () => {
      await freshImport()

      await expect(
        capturedStorage!.removeItem("nonexistent")
      ).resolves.not.toThrow()
    })

    it("handles multiple keys independently", async () => {
      await freshImport()

      await capturedStorage!.setItem("a", "1")
      await capturedStorage!.setItem("b", "2")
      expect(await capturedStorage!.getItem("a")).toBe("1")
      expect(await capturedStorage!.getItem("b")).toBe("2")

      await capturedStorage!.removeItem("a")
      expect(await capturedStorage!.getItem("a")).toBeNull()
      expect(await capturedStorage!.getItem("b")).toBe("2")
    })

    it("stores empty string values", async () => {
      await freshImport()

      await capturedStorage!.setItem("empty", "")
      const result = await capturedStorage!.getItem("empty")
      expect(result).toBe("")
    })

    it("stores large JSON strings", async () => {
      await freshImport()

      const largeValue = JSON.stringify({
        queries: Array.from({ length: 100 }, (_, i) => ({
          key: [`query-${i}`],
          data: `value-${i}`,
        })),
      })
      await capturedStorage!.setItem("large", largeValue)
      const result = await capturedStorage!.getItem("large")
      expect(result).toBe(largeValue)
    })

    it("caches the database connection across calls", async () => {
      await freshImport()

      await capturedStorage!.setItem("k1", "v1")
      await capturedStorage!.setItem("k2", "v2")
      expect(await capturedStorage!.getItem("k1")).toBe("v1")
      expect(await capturedStorage!.getItem("k2")).toBe("v2")
    })
  })

  describe("when IndexedDB is unavailable", () => {
    it("getItem returns null", async () => {
      const origIndexedDB = globalThis.indexedDB
      // @ts-expect-error - removing indexedDB for test
      delete globalThis.indexedDB

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
      await freshImport()

      const result = await capturedStorage!.getItem("any-key")
      expect(result).toBeNull()

      warnSpy.mockRestore()
      if (origIndexedDB) globalThis.indexedDB = origIndexedDB
    })

    it("setItem completes without throwing", async () => {
      const origIndexedDB = globalThis.indexedDB
      // @ts-expect-error - removing indexedDB for test
      delete globalThis.indexedDB

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
      await freshImport()

      await expect(
        capturedStorage!.setItem("key", "value")
      ).resolves.toBeUndefined()

      warnSpy.mockRestore()
      if (origIndexedDB) globalThis.indexedDB = origIndexedDB
    })

    it("removeItem completes without throwing", async () => {
      const origIndexedDB = globalThis.indexedDB
      // @ts-expect-error - removing indexedDB for test
      delete globalThis.indexedDB

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
      await freshImport()

      await expect(capturedStorage!.removeItem("key")).resolves.toBeUndefined()

      warnSpy.mockRestore()
      if (origIndexedDB) globalThis.indexedDB = origIndexedDB
    })

    it("logs a console.warn about IndexedDB not being available", async () => {
      const origIndexedDB = globalThis.indexedDB
      // @ts-expect-error - removing indexedDB for test
      delete globalThis.indexedDB

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
      await freshImport()

      await capturedStorage!.getItem("key")

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("IndexedDB not available")
      )

      warnSpy.mockRestore()
      if (origIndexedDB) globalThis.indexedDB = origIndexedDB
    })
  })

  describe("when IndexedDB open fails", () => {
    it("getItem returns null on open error", async () => {
      const mockIndexedDB = {
        open: () => {
          const request = {
            result: null,
            error: new DOMException("Blocked"),
            onerror: null as ((ev: unknown) => void) | null,
            onsuccess: null as ((ev: unknown) => void) | null,
            onupgradeneeded: null as ((ev: unknown) => void) | null,
          }
          setTimeout(() => {
            request.onerror?.(new Event("error"))
          }, 0)
          return request
        },
      }

      // @ts-expect-error - partial IDB mock
      globalThis.indexedDB = mockIndexedDB

      await freshImport()
      const result = await capturedStorage!.getItem("key")
      expect(result).toBeNull()

      // @ts-expect-error - cleanup
      delete globalThis.indexedDB
    })

    it("setItem silently fails on open error", async () => {
      const mockIndexedDB = {
        open: () => {
          const request = {
            result: null,
            error: new DOMException("Blocked"),
            onerror: null as ((ev: unknown) => void) | null,
            onsuccess: null as ((ev: unknown) => void) | null,
            onupgradeneeded: null as ((ev: unknown) => void) | null,
          }
          setTimeout(() => {
            request.onerror?.(new Event("error"))
          }, 0)
          return request
        },
      }

      // @ts-expect-error - partial IDB mock
      globalThis.indexedDB = mockIndexedDB

      await freshImport()
      // First call triggers open which fails, setting dbUnavailable=true
      await capturedStorage!.setItem("key1", "v1")
      // Subsequent calls bail out early via dbUnavailable check
      await capturedStorage!.setItem("key2", "v2")

      // @ts-expect-error - cleanup
      delete globalThis.indexedDB
    })

    it("removeItem silently fails on open error", async () => {
      const mockIndexedDB = {
        open: () => {
          const request = {
            result: null,
            error: new DOMException("Blocked"),
            onerror: null as ((ev: unknown) => void) | null,
            onsuccess: null as ((ev: unknown) => void) | null,
            onupgradeneeded: null as ((ev: unknown) => void) | null,
          }
          setTimeout(() => {
            request.onerror?.(new Event("error"))
          }, 0)
          return request
        },
      }

      // @ts-expect-error - partial IDB mock
      globalThis.indexedDB = mockIndexedDB

      await freshImport()
      // First call triggers open which fails, setting dbUnavailable=true
      await capturedStorage!.removeItem("key1")
      // Subsequent calls bail out early via dbUnavailable check
      await capturedStorage!.removeItem("key2")

      // @ts-expect-error - cleanup
      delete globalThis.indexedDB
    })
  })

  describe("checkIndexedDBAvailable first-call behavior", () => {
    beforeEach(() => {
      installFakeIndexedDB()
    })

    afterEach(() => {
      uninstallFakeIndexedDB()
    })

    it("first storage call on fresh module succeeds", async () => {
      // checkIndexedDBAvailable() returns true on first call when IndexedDB
      // IS available, so the first openDatabase() call works correctly.
      await freshImport()
      await capturedStorage!.setItem("key", "value")
      const result = await capturedStorage!.getItem("key")
      expect(result).toBe("value")
    })

    it("subsequent calls continue to work", async () => {
      await freshImport()
      await capturedStorage!.setItem("key1", "value1")
      await capturedStorage!.setItem("key2", "value2")
      expect(await capturedStorage!.getItem("key1")).toBe("value1")
      expect(await capturedStorage!.getItem("key2")).toBe("value2")
    })
  })

  describe("database connection lifecycle", () => {
    beforeEach(() => {
      installFakeIndexedDB()
    })

    afterEach(() => {
      uninstallFakeIndexedDB()
    })

    it("creates the object store on first open (upgradeneeded)", async () => {
      await freshImport()

      await capturedStorage!.setItem("key", "value")
      const result = await capturedStorage!.getItem("key")
      expect(result).toBe("value")
    })
  })
})

// ============================================================================
// Tests: Module consistency
// ============================================================================

describe("module consistency", () => {
  beforeEach(() => {
    installFakeIndexedDB()
  })

  afterEach(() => {
    uninstallFakeIndexedDB()
  })

  it("gcTime >= maxAge (prevents premature garbage collection)", async () => {
    const { queryClient, persistOptions } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.gcTime).toBeGreaterThanOrEqual(
      persistOptions.maxAge!
    )
  })

  it("staleTime <= maxAge (data refetches before persistence expires)", async () => {
    const { queryClient, persistOptions } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.staleTime).toBeLessThanOrEqual(
      persistOptions.maxAge!
    )
  })
})

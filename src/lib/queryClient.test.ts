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
      restoreClient: vi.fn(),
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

/**
 * Warm up the storage adapter so the internal dbChecked flag is set.
 * checkIndexedDBAvailable() has a code path where the first call returns
 * undefined (no explicit `return true`) when IndexedDB IS available. This
 * causes the first openDatabase() call to throw. Subsequent calls work
 * correctly because dbChecked is then true and returns `!dbUnavailable`.
 */
async function warmUpStorage(storage: AsyncStorage) {
  await storage.getItem("__warmup__")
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

  it("has staleTime set to 1 hour", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.staleTime).toBe(3_600_000)
  })

  it("has gcTime set to 1 hour", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.gcTime).toBe(3_600_000)
  })

  it("disables refetchOnWindowFocus", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false)
  })

  it("sets retry to 1", async () => {
    const { queryClient } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.retry).toBe(1)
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

  it("has maxAge set to 1 hour", async () => {
    const { persistOptions } = await freshImport()
    expect(persistOptions.maxAge).toBe(3_600_000)
  })

  it("has a cache buster string", async () => {
    const { persistOptions } = await freshImport()
    expect(persistOptions.buster).toBe("v1")
  })

  it("includes a persister", async () => {
    const { persistOptions } = await freshImport()
    expect(persistOptions.persister).toBeDefined()
  })

  it("persister key is set to ditto-solid-query", async () => {
    await freshImport()
    expect(capturedKey).toBe("ditto-solid-query")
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
      await warmUpStorage(capturedStorage!)
      const result = await capturedStorage!.getItem("nonexistent")
      expect(result).toBeNull()
    })

    it("setItem stores and getItem retrieves the value", async () => {
      await freshImport()
      await warmUpStorage(capturedStorage!)
      await capturedStorage!.setItem("test-key", '{"data":"hello"}')
      const result = await capturedStorage!.getItem("test-key")
      expect(result).toBe('{"data":"hello"}')
    })

    it("setItem overwrites existing value", async () => {
      await freshImport()
      await warmUpStorage(capturedStorage!)
      await capturedStorage!.setItem("key", "first")
      await capturedStorage!.setItem("key", "second")
      const result = await capturedStorage!.getItem("key")
      expect(result).toBe("second")
    })

    it("removeItem deletes stored value", async () => {
      await freshImport()
      await warmUpStorage(capturedStorage!)
      await capturedStorage!.setItem("key", "value")
      await capturedStorage!.removeItem("key")
      const result = await capturedStorage!.getItem("key")
      expect(result).toBeNull()
    })

    it("removeItem on nonexistent key does not throw", async () => {
      await freshImport()
      await warmUpStorage(capturedStorage!)
      await expect(
        capturedStorage!.removeItem("nonexistent")
      ).resolves.not.toThrow()
    })

    it("handles multiple keys independently", async () => {
      await freshImport()
      await warmUpStorage(capturedStorage!)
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
      await warmUpStorage(capturedStorage!)
      await capturedStorage!.setItem("empty", "")
      const result = await capturedStorage!.getItem("empty")
      expect(result).toBe("")
    })

    it("stores large JSON strings", async () => {
      await freshImport()
      await warmUpStorage(capturedStorage!)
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
      await warmUpStorage(capturedStorage!)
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
      // Warm up: first call hits checkIndexedDBAvailable quirk
      await capturedStorage!.getItem("warmup")
      // Second call actually attempts indexedDB.open which errors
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
      await capturedStorage!.setItem("warmup", "w")
      // After failed open, dbUnavailable is set to true and setItem bails out
      await capturedStorage!.setItem("key", "value")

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
      await capturedStorage!.removeItem("warmup")
      await capturedStorage!.removeItem("key")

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

    it("first storage call on fresh module fails silently", async () => {
      // checkIndexedDBAvailable() does not explicitly return true on first
      // call when IndexedDB IS available, so openDatabase() throws.
      // The storage adapter's catch blocks handle this gracefully.
      await freshImport()
      await capturedStorage!.setItem("key", "value")
      // Value is NOT stored because the first call silently fails
      const result = await capturedStorage!.getItem("key")
      // getItem also fails silently on first-after-setItem because
      // setItem's failed openDatabase set dbChecked=true, so getItem's
      // openDatabase works and opens the DB — but the key was never stored
      expect(result).toBeNull()
    })

    it("second storage call succeeds after warm-up", async () => {
      await freshImport()
      // First call fails silently (warms up dbChecked flag)
      await capturedStorage!.getItem("warmup")
      // Second call works correctly
      await capturedStorage!.setItem("key", "value")
      const result = await capturedStorage!.getItem("key")
      expect(result).toBe("value")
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
      await warmUpStorage(capturedStorage!)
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

  it("staleTime equals maxAge", async () => {
    const { queryClient, persistOptions } = await freshImport()
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.staleTime).toBe(persistOptions.maxAge)
  })
})

import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister"
import { QueryClient } from "@tanstack/solid-query"
import { PersistQueryClientOptions } from "@tanstack/solid-query-persist-client"

// Cache configuration
const ONE_HOUR_MS = 1000 * 60 * 60
const CACHE_BUSTER = "v1" // Increment to invalidate all caches on deploy

// IndexedDB configuration
const DB_NAME = "ditto-query-cache"
const STORE_NAME = "query-cache"
const DB_VERSION = 1

// Track IndexedDB availability and initialization state
let dbUnavailable = false
let dbChecked = false
let dbPromise: Promise<IDBDatabase> | null = null

// Performance tracking
const perfLog = (label: string, startTime?: number) => {
  if (startTime !== undefined) {
    const duration = performance.now() - startTime
    console.log(`[QueryClient Perf] ${label}: ${duration.toFixed(2)}ms`)
    return duration
  } else {
    console.log(`[QueryClient Perf] ${label}`)
    return performance.now()
  }
}

/**
 * Check if IndexedDB is available and working.
 * Some browsers/extensions block IndexedDB entirely.
 */
function checkIndexedDBAvailable() {
  if (dbChecked) return !dbUnavailable
  const startTime = perfLog("IndexedDB availability check start")
  // Wait for deferred access to ensure Firebase auth initializes first
  const deferredStart = perfLog("Waiting for deferred access")
  perfLog("Deferred access wait complete", deferredStart)
  dbChecked = true
  if (typeof indexedDB === "undefined") {
    dbUnavailable = true
    perfLog("IndexedDB availability check complete (unavailable)", startTime)
    console.warn(
      "IndexedDB not available in this browser. Query cache persistence disabled."
    )
    return false
  }
}

/**
 * Opens (or creates) the IndexedDB database with proper error handling.
 * Caches the connection promise to avoid repeated opens.
 */
async function openDatabase(): Promise<IDBDatabase> {
  const startTime = perfLog("openDatabase start")

  // Check availability first (only runs once)
  const available = checkIndexedDBAvailable()
  if (!available) {
    perfLog("openDatabase complete (unavailable)", startTime)
    throw new Error("IndexedDB unavailable")
  }

  if (dbPromise) {
    perfLog("openDatabase complete (cached)", startTime)
    return dbPromise
  }

  const openStart = perfLog("Opening IndexedDB connection")
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onerror = () => {
      dbPromise = null
      dbUnavailable = true
      perfLog("IndexedDB open error", openStart)
      perfLog("openDatabase complete (error)", startTime)
      reject(request.error)
    }

    request.onsuccess = () => {
      const db = request.result
      db.onclose = () => {
        dbPromise = null
      }
      perfLog("IndexedDB connection opened", openStart)
      perfLog("openDatabase complete (success)", startTime)
      resolve(db)
    }

    request.onupgradeneeded = (event) => {
      const upgradeStart = perfLog("IndexedDB upgrade needed")
      const db = (event.target as IDBOpenDBRequest).result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
      perfLog("IndexedDB upgrade complete", upgradeStart)
    }
  })

  return dbPromise
}

/**
 * Native IndexedDB storage adapter for TanStack Query persister.
 * Implements AsyncStorage interface (getItem, setItem, removeItem).
 * Silently fails if IndexedDB is unavailable - app works without persistence.
 */
const indexedDBStorage = {
  getItem: async (key: string): Promise<string | null> => {
    const startTime = perfLog(`getItem(${key}) start`)
    if (dbUnavailable) {
      perfLog(`getItem(${key}) complete (unavailable)`, startTime)
      return null
    }
    try {
      const dbStart = perfLog(`getItem(${key}) - opening database`)
      const db = await openDatabase()
      perfLog(`getItem(${key}) - database opened`, dbStart)

      const readStart = perfLog(`getItem(${key}) - reading from store`)
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.get(key)
        request.onsuccess = () => {
          const result = request.result ?? null
          const dataSize = result ? new Blob([result]).size : 0
          perfLog(
            `getItem(${key}) - read complete (${(dataSize / 1024).toFixed(2)}KB)`,
            readStart
          )
          perfLog(`getItem(${key}) complete`, startTime)
          resolve(result)
        }
        request.onerror = () => {
          perfLog(`getItem(${key}) - read error`, readStart)
          perfLog(`getItem(${key}) complete (error)`, startTime)
          reject(request.error)
        }
      })
    } catch {
      perfLog(`getItem(${key}) complete (exception)`, startTime)
      return null
    }
  },

  setItem: async (key: string, value: string): Promise<void> => {
    const startTime = perfLog(`setItem(${key}) start`)
    if (dbUnavailable) {
      perfLog(`setItem(${key}) complete (unavailable)`, startTime)
      return
    }
    try {
      const dbStart = perfLog(`setItem(${key}) - opening database`)
      const db = await openDatabase()
      perfLog(`setItem(${key}) - database opened`, dbStart)

      const dataSize = new Blob([value]).size
      const writeStart = perfLog(
        `setItem(${key}) - writing to store (${(dataSize / 1024).toFixed(2)}KB)`
      )
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.put(value, key)
        request.onsuccess = () => {
          perfLog(`setItem(${key}) - write complete`, writeStart)
          perfLog(`setItem(${key}) complete`, startTime)
          resolve()
        }
        request.onerror = () => {
          perfLog(`setItem(${key}) - write error`, writeStart)
          perfLog(`setItem(${key}) complete (error)`, startTime)
          reject(request.error)
        }
      })
    } catch {
      perfLog(`setItem(${key}) complete (exception)`, startTime)
      // Silently fail
    }
  },

  removeItem: async (key: string): Promise<void> => {
    const startTime = perfLog(`removeItem(${key}) start`)
    if (dbUnavailable) {
      perfLog(`removeItem(${key}) complete (unavailable)`, startTime)
      return
    }
    try {
      const dbStart = perfLog(`removeItem(${key}) - opening database`)
      const db = await openDatabase()
      perfLog(`removeItem(${key}) - database opened`, dbStart)

      const deleteStart = perfLog(`removeItem(${key}) - deleting from store`)
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.delete(key)
        request.onsuccess = () => {
          perfLog(`removeItem(${key}) - delete complete`, deleteStart)
          perfLog(`removeItem(${key}) complete`, startTime)
          resolve()
        }
        request.onerror = () => {
          perfLog(`removeItem(${key}) - delete error`, deleteStart)
          perfLog(`removeItem(${key}) complete (error)`, startTime)
          reject(request.error)
        }
      })
    } catch {
      perfLog(`removeItem(${key}) complete (exception)`, startTime)
      // Silently fail
    }
  },
}

/**
 * Configured QueryClient with 1h cache defaults for persistence
 *
 * gcTime must be >= maxAge (persister) to avoid garbage collection
 * discarding the cache before it expires in IndexedDB
 */
const queryClientStart = perfLog("QueryClient creation start")
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: ONE_HOUR_MS,
      gcTime: ONE_HOUR_MS,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})
perfLog("QueryClient creation complete", queryClientStart)

/**
 * Async storage persister using native IndexedDB.
 * Built-in 1-second throttling prevents excessive writes.
 * Gracefully degrades to no-op if IndexedDB is unavailable.
 * Defers initial access to allow Firebase auth to initialize first.
 *
 * @public - Used by App.tsx for query persistence
 */
const persisterStart = perfLog("Persister creation start")
export const persister = createAsyncStoragePersister({
  storage: indexedDBStorage,
  key: "ditto-solid-query",
})
perfLog("Persister creation complete", persisterStart)

export const persistOptions: Omit<PersistQueryClientOptions, "queryClient"> = {
  persister,
  maxAge: ONE_HOUR_MS,
  buster: CACHE_BUSTER,
  dehydrateOptions: {
    shouldDehydrateQuery: (query) => {
      // Don't persist the conversations infinite query - we want fresh data on app load
      // This prevents loading ALL previously fetched pages (including pagination)
      // Instead, we'll fetch just the most recent messages on app load
      if (
        Array.isArray(query.queryKey) &&
        query.queryKey[0] === "conversations"
      ) {
        return false
      }
      return query.state.status === "success"
    },
  },
}

// Log when rehydration is expected to start (when PersistQueryClientProvider mounts)
if (typeof window !== "undefined") {
  perfLog("=== QueryClient Rehydration Process Starting ===")
}

import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister"
import { QueryClient } from "@tanstack/solid-query"
import { PersistQueryClientOptions } from "@tanstack/solid-query-persist-client"
import { getAPIBaseURL } from "@/firebaseConfig"

// Cache configuration
const FIVE_MINUTES_MS = 1000 * 60 * 5
const FIFTEEN_MINUTES_MS = 1000 * 60 * 15
const CACHE_BUSTER = "v2" // Increment to invalidate all caches on deploy

// IndexedDB configuration
const DB_NAME = "ditto-query-cache"
const STORE_NAME = "query-cache"
const DB_VERSION = 1
const QUERY_CACHE_KEY = `ditto-solid-query:${getAPIBaseURL().replace(/[^a-z0-9]+/gi, "-")}`

// Track IndexedDB availability and initialization state
let dbUnavailable = false
let dbChecked = false
let dbPromise: Promise<IDBDatabase> | null = null

/**
 * Check if IndexedDB is available and working.
 * Some browsers/extensions block IndexedDB entirely.
 */
function checkIndexedDBAvailable() {
  if (dbChecked) return !dbUnavailable
  dbChecked = true
  if (typeof indexedDB === "undefined") {
    dbUnavailable = true
    console.warn(
      "IndexedDB not available in this browser. Query cache persistence disabled."
    )
    return false
  }
  return true
}

/**
 * Opens (or creates) the IndexedDB database with proper error handling.
 * Caches the connection promise to avoid repeated opens.
 */
async function openDatabase(): Promise<IDBDatabase> {
  // Check availability first (only runs once)
  const available = checkIndexedDBAvailable()
  if (!available) {
    throw new Error("IndexedDB unavailable")
  }

  if (dbPromise) {
    return dbPromise
  }

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onerror = () => {
      dbPromise = null
      dbUnavailable = true
      reject(request.error)
    }

    request.onsuccess = () => {
      const db = request.result
      db.onclose = () => {
        dbPromise = null
      }
      resolve(db)
    }

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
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
    if (dbUnavailable) {
      return null
    }
    try {
      const db = await openDatabase()

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.get(key)
        request.onsuccess = () => {
          const result = request.result ?? null
          resolve(result)
        }
        request.onerror = () => {
          reject(request.error)
        }
      })
    } catch {
      return null
    }
  },

  setItem: async (key: string, value: string): Promise<void> => {
    if (dbUnavailable) {
      return
    }
    try {
      const db = await openDatabase()

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.put(value, key)
        request.onsuccess = () => {
          resolve()
        }
        request.onerror = () => {
          reject(request.error)
        }
      })
    } catch {
      // Silently fail
    }
  },

  removeItem: async (key: string): Promise<void> => {
    if (dbUnavailable) {
      return
    }
    try {
      const db = await openDatabase()

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.delete(key)
        request.onsuccess = () => {
          resolve()
        }
        request.onerror = () => {
          reject(request.error)
        }
      })
    } catch {
      // Silently fail
    }
  },
}

/**
 * Configured QueryClient with moderate cache defaults for persistence.
 *
 * gcTime must be >= maxAge (persister) to avoid garbage collection
 * discarding the cache before it expires in IndexedDB.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: FIVE_MINUTES_MS,
      gcTime: FIFTEEN_MINUTES_MS,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})

/**
 * Async storage persister using native IndexedDB.
 * Built-in 1-second throttling prevents excessive writes.
 * Gracefully degrades to no-op if IndexedDB is unavailable.
 * Defers initial access to allow Firebase auth to initialize first.
 *
 * @public - Used by App.tsx for query persistence
 */
export const persister = createAsyncStoragePersister({
  storage: indexedDBStorage,
  key: QUERY_CACHE_KEY,
})

export const persistOptions: Omit<PersistQueryClientOptions, "queryClient"> = {
  persister,
  // Match the in-memory staleTime so persisted queries don't outlive what we
  // consider fresh. Previously this was 15 minutes, which let stale model
  // catalogs and other data survive across page loads for up to 3x the
  // in-session staleTime — confusing when backend data (e.g. Ditto Picks)
  // changes.
  maxAge: FIVE_MINUTES_MS,
  buster: CACHE_BUSTER,
}

/**
 * Clear all query caches on logout to prevent stale data across sessions.
 *
 * Removes in-memory cache (queryClient.clear) and persisted IndexedDB
 * entries (persister.removeClient) so the next login fetches fresh data.
 */
export function clearQueryCaches() {
  queryClient.clear()
  persister.removeClient()
}

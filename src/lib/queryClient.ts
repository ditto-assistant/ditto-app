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

/**
 * Native IndexedDB storage adapter for TanStack Query persister.
 * Implements AsyncStorage interface (getItem, setItem, removeItem).
 */
const indexedDBStorage = {
  getItem: async (key: string): Promise<string | null> => {
    try {
      const db = await openDatabase()
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.get(key)

        request.onsuccess = () => {
          resolve(request.result ?? null)
        }
        request.onerror = () => {
          reject(request.error)
        }
      })
    } catch (err) {
      console.warn("IndexedDB getItem failed:", err)
      return null
    }
  },

  setItem: async (key: string, value: string): Promise<void> => {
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
    } catch (err) {
      console.warn("IndexedDB setItem failed:", err)
    }
  },

  removeItem: async (key: string): Promise<void> => {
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
    } catch (err) {
      console.warn("IndexedDB removeItem failed:", err)
    }
  },
}

// Cached database connection
let dbPromise: Promise<IDBDatabase> | null = null

/**
 * Opens (or creates) the IndexedDB database with proper error handling.
 * Caches the connection promise to avoid repeated opens.
 */
function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onerror = () => {
      dbPromise = null // Reset cache on error so we can retry
      reject(request.error)
    }

    request.onsuccess = () => {
      const db = request.result

      // Handle connection closing unexpectedly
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
 * Configured QueryClient with 1h cache defaults for persistence
 *
 * gcTime must be >= maxAge (persister) to avoid garbage collection
 * discarding the cache before it expires in IndexedDB
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: ONE_HOUR_MS, // Data considered fresh for 1 hour
      gcTime: ONE_HOUR_MS, // Keep in memory for 1 hour (v5 renamed cacheTime to gcTime)
      refetchOnWindowFocus: false, // Don't refetch on window focus for persisted queries
      retry: 1, // Single retry on failure
    },
  },
})

/**
 * Async storage persister using native IndexedDB.
 * Built-in 1-second throttling prevents excessive writes.
 *
 * @public - Used by App.tsx for query persistence
 */
export const persister = createAsyncStoragePersister({
  storage: indexedDBStorage,
  key: "ditto-solid-query",
})

export const persistOptions: Omit<PersistQueryClientOptions, "queryClient"> = {
  persister,
  maxAge: ONE_HOUR_MS,
  buster: CACHE_BUSTER,
  dehydrateOptions: {
    // Only persist successful queries (not pending/error states)
    shouldDehydrateQuery: (query) => {
      return query.state.status === "success"
    },
  },
}

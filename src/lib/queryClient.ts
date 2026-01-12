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

// Defer IndexedDB access to avoid competing with Firebase auth for IndexedDB
// Firebase uses IndexedDB for auth persistence and needs priority access
let deferredUntil: Promise<void> | null = null

function getDeferredAccess(): Promise<void> {
  if (deferredUntil) return deferredUntil

  deferredUntil = new Promise((resolve) => {
    // Use requestIdleCallback if available, otherwise setTimeout
    // This ensures Firebase auth has had time to initialize first
    const defer = window.requestIdleCallback || ((cb) => setTimeout(cb, 500))
    defer(() => resolve())
  })

  return deferredUntil
}

/**
 * Check if IndexedDB is available and working.
 * Some browsers/extensions block IndexedDB entirely.
 */
async function checkIndexedDBAvailable(): Promise<boolean> {
  if (dbChecked) return !dbUnavailable

  // Wait for deferred access to ensure Firebase auth initializes first
  await getDeferredAccess()

  dbChecked = true

  // Check if indexedDB global exists
  if (typeof indexedDB === "undefined") {
    dbUnavailable = true
    console.warn(
      "IndexedDB not available in this browser. Query cache persistence disabled."
    )
    return false
  }

  // Try to open a test database to verify IndexedDB actually works
  try {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("__idb_test__", 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        request.result.close()
        // Clean up test database
        indexedDB.deleteDatabase("__idb_test__")
        resolve()
      }
    })
    return true
  } catch (err) {
    dbUnavailable = true
    console.warn(
      "IndexedDB is blocked or unavailable. Query cache persistence disabled.",
      err instanceof Error ? err.message : err
    )
    return false
  }
}

/**
 * Opens (or creates) the IndexedDB database with proper error handling.
 * Caches the connection promise to avoid repeated opens.
 */
async function openDatabase(): Promise<IDBDatabase> {
  // Check availability first (only runs once)
  const available = await checkIndexedDBAvailable()
  if (!available) {
    throw new Error("IndexedDB unavailable")
  }

  if (dbPromise) return dbPromise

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
    if (dbUnavailable) return null
    try {
      const db = await openDatabase()
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.get(key)
        request.onsuccess = () => resolve(request.result ?? null)
        request.onerror = () => reject(request.error)
      })
    } catch {
      return null
    }
  },

  setItem: async (key: string, value: string): Promise<void> => {
    if (dbUnavailable) return
    try {
      const db = await openDatabase()
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.put(value, key)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      })
    } catch {
      // Silently fail
    }
  },

  removeItem: async (key: string): Promise<void> => {
    if (dbUnavailable) return
    try {
      const db = await openDatabase()
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite")
        const store = transaction.objectStore(STORE_NAME)
        const request = store.delete(key)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      })
    } catch {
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
  key: "ditto-solid-query",
})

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

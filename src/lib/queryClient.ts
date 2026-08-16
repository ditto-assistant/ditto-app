import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister"
import { QueryClient } from "@tanstack/solid-query"
import { PersistQueryClientOptions } from "@tanstack/solid-query-persist-client"
import { getAPIBaseURL } from "@/firebaseConfig"

// Cache configuration
const FIVE_MINUTES_MS = 1000 * 60 * 5
const FIFTEEN_MINUTES_MS = 1000 * 60 * 15
// Increment to invalidate ALL persisted caches on deploy. MUST be bumped whenever
// a persisted query's key or data shape changes, or existing users rehydrate the
// old shape into new code and crash (e.g. #1920 multi-account added
// accountScopedStateVersion to query keys + reshaped useThreads/useConversationHistory
// without a bump → stuck skeleton screen surviving hard refresh). The self-healing
// boundary below is the backstop; this is the deterministic per-deploy fix.
const CACHE_BUSTER = "v5"
const MAX_PERSISTED_QUERY_CHARACTERS = 128 * 1024
const NON_PERSISTED_QUERY_PREFIXES = new Set([
  "agent-artifacts",
  "agent-artifact",
  "agent-projects",
  "agent-jobs",
  "agent-job",
  "agent-job-scope",
  "agent-job-artifacts",
  "agent-job-artifacts-infinite",
  "native-live-activity-jobs",
  "modelsV5",
  "openRouterModels",
  "gmModels",
  "providerModels",
  "user-search",
  "company-search",
])

interface PersistableQuery {
  queryKey: readonly unknown[]
  state: {
    data?: unknown
    status: string
  }
}

/**
 * Keep rehydration bounded to compact, successful data that helps first paint.
 * Large histories are still retained in the in-memory cache for the session;
 * they simply do not impose JSON parse/allocation costs on every cold launch.
 */
export function shouldPersistQuery(query: PersistableQuery): boolean {
  if (query.state.status !== "success" || query.state.data === undefined) {
    return false
  }

  const prefix = query.queryKey[0]
  if (typeof prefix === "string" && NON_PERSISTED_QUERY_PREFIXES.has(prefix)) {
    return false
  }

  try {
    return (
      JSON.stringify(query.state.data).length <= MAX_PERSISTED_QUERY_CHARACTERS
    )
  } catch {
    return false
  }
}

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
  dehydrateOptions: {
    shouldDehydrateQuery: shouldPersistQuery,
  },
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

// Session guard so a genuine (non-cache) crash can't reload-loop the app.
const CACHE_RECOVERY_FLAG = "ditto-cache-recovery-attempted"

/**
 * Self-heal a hard crash caused by rehydrating a stale/incompatible persisted
 * query cache — the failure mode where a query key/shape changed without a
 * CACHE_BUSTER bump, so existing users' persisted data crashes the new code on
 * startup and the app sticks in a skeleton state that survives hard refreshes
 * (the reload just rehydrates the same poison). Clears the persisted cache and
 * reloads ONCE per browser session; the guard prevents a reload loop if the
 * crash is not cache-related (then the error UI shows instead).
 *
 * Returns true if a recovery reload was scheduled.
 */
export function attemptPersistedCacheRecovery(): boolean {
  try {
    if (sessionStorage.getItem(CACHE_RECOVERY_FLAG)) return false
    sessionStorage.setItem(CACHE_RECOVERY_FLAG, "1")
  } catch {
    // No sessionStorage (privacy mode / blocked) — can't guard against a loop,
    // so don't auto-reload; fall back to the visible error UI.
    return false
  }
  // Drop the persisted client BEFORE reloading so the next boot starts clean.
  // Fire-and-forget with a reload in finally so removeClient completes first.
  void Promise.resolve()
    .then(() => queryClient.clear())
    .then(() => persister.removeClient())
    .catch(() => {})
    .finally(() => window.location.reload())
  return true
}

/**
 * Clear the recovery guard once the app has rendered successfully (call from a
 * success-path mount), so a future unrelated crash can also self-heal once.
 */
export function markAppRenderHealthy() {
  try {
    sessionStorage.removeItem(CACHE_RECOVERY_FLAG)
  } catch {
    // ignore
  }
}

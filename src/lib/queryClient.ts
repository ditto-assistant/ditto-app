import { QueryClient } from "@tanstack/solid-query"
import {
  PersistedClient,
  Persister,
  PersistQueryClientOptions,
} from "@tanstack/solid-query-persist-client"
import { del, get, set } from "idb-keyval"

// Cache configuration
const ONE_HOUR_MS = 1000 * 60 * 60
const CACHE_BUSTER = "v1" // Increment to invalidate all caches on deploy

/**
 * Creates an IndexedDB persister for Solid Query cache.
 * Uses JSON serialization to ensure only serializable data is stored,
 * avoiding DataCloneError with functions, Dates, etc.
 *
 * @public - Used by App.tsx for query persistence
 * @see https://tanstack.com/query/latest/docs/framework/solid/plugins/persistQueryClient#building-a-persister
 */
export function createIDBPersister(
  idbValidKey: IDBValidKey = "ditto-solid-query"
): Persister {
  return {
    persistClient: async (client: PersistedClient) => {
      try {
        // JSON serialize to strip non-serializable data (functions, symbols, etc.)
        const serialized = JSON.stringify(client)
        await set(idbValidKey, serialized)
      } catch (err) {
        // Silently fail if IndexedDB write fails (e.g., private browsing, serialization error)
        console.warn("Failed to persist query client to IndexedDB:", err)
      }
    },
    restoreClient: async () => {
      try {
        const serialized = await get<string>(idbValidKey)
        if (!serialized) return undefined
        return JSON.parse(serialized) as PersistedClient
      } catch (err) {
        console.warn("Failed to restore query client from IndexedDB:", err)
        return undefined
      }
    },
    removeClient: async () => {
      try {
        await del(idbValidKey)
      } catch (err) {
        console.warn("Failed to remove query client from IndexedDB:", err)
      }
    },
  }
}

/**
 * Configured QueryClient with 1h cache defaults for persistence
 *
 * cacheTime must be >= maxAge (persister) to avoid garbage collection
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

/** @public - Used by App.tsx persistOptions */
export const persister = createIDBPersister()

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

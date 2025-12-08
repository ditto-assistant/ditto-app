import { QueryClient } from "@tanstack/react-query"
import { get, set, del } from "idb-keyval"
import {
  PersistedClient,
  Persister,
} from "@tanstack/react-query-persist-client"

// Cache configuration
const ONE_HOUR_MS = 1000 * 60 * 60
const CACHE_BUSTER = "v1" // Increment to invalidate all caches on deploy

/**
 * Creates an IndexedDB persister for React Query cache
 * https://tanstack.com/query/v4/docs/framework/react/plugins/persistQueryClient#building-a-persister
 */
export function createIDBPersister(
  idbValidKey: IDBValidKey = "ditto-react-query"
): Persister {
  return {
    persistClient: async (client: PersistedClient) => {
      await set(idbValidKey, client)
    },
    restoreClient: async () => {
      return await get<PersistedClient>(idbValidKey)
    },
    removeClient: async () => {
      await del(idbValidKey)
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

export const persister = createIDBPersister()

export const persistOptions = {
  persister,
  maxAge: ONE_HOUR_MS,
  buster: CACHE_BUSTER,
}

import { useQuery } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import {
  Memory,
  SearchWithDetailsResponse,
  searchMemoriesWithDetails,
} from "@/api/memories"
import { useAuth } from "./useAuth"

// Query keys for consistent caching
export const memoriesKeys = {
  all: ["memories"] as const,
  search: (userID: string, queries: string[]) =>
    [
      ...memoriesKeys.all,
      "search",
      userID,
      [...queries].sort().join("|"),
    ] as const,
  byId: (userID: string, pairID: string) =>
    [...memoriesKeys.all, "byId", userID, pairID] as const,
}

const ONE_HOUR_MS = 1000 * 60 * 60

interface MemoriesWithDetails {
  memories: Memory[]
  pairDetails: SearchWithDetailsResponse["details"]
}

interface UseSearchMemoriesWithDetailsResult {
  data: MemoriesWithDetails | null
  isLoading: boolean
  isError: boolean
  error: string | null
  search: (query: string) => void
  reset: () => void
  searchTerm: string
}

/**
 * Hook to search memories and fetch their pair details with caching.
 * Supports both programmatic searches and manual reset.
 *
 * @param defaultQueries - Optional initial queries to run on mount
 */
export function useSearchMemoriesWithDetails(
  defaultQueries?: string[]
): UseSearchMemoriesWithDetailsResult {
  const { user } = useAuth()
  const [currentQuery, setCurrentQuery] = createSignal<string[]>(
    defaultQueries ?? []
  )
  const [searchTerm, setSearchTerm] = createSignal<string>(
    defaultQueries?.length === 1
      ? defaultQueries[0]
      : (defaultQueries?.length ?? 0) > 1
        ? "Top Memory Subjects"
        : ""
  )

  const query = useQuery(() => ({
    queryKey: memoriesKeys.search(user()?.uid ?? "", currentQuery()),
    queryFn: async (): Promise<MemoriesWithDetails> => {
      if (!user()?.uid || currentQuery().length === 0) {
        return { memories: [], pairDetails: {} }
      }

      // Single combined API call - returns full Memory objects and pair details
      const result = await searchMemoriesWithDetails(
        user()!.uid,
        currentQuery()
      )

      if (result.err) {
        throw new Error(result.err)
      }

      if (!result.ok) {
        return { memories: [], pairDetails: {} }
      }

      // Details are already transformed by Zod schema with timestampFormatted
      return {
        memories: result.ok.memories,
        pairDetails: result.ok.details,
      }
    },
    enabled: !!user()?.uid && currentQuery().length > 0,
    staleTime: ONE_HOUR_MS,
    gcTime: ONE_HOUR_MS,
  }))

  const search = (term: string) => {
    setSearchTerm(term)
    setCurrentQuery([term])
  }

  const reset = () => {
    setSearchTerm(
      defaultQueries?.length === 1
        ? defaultQueries[0]
        : (defaultQueries?.length ?? 0) > 1
          ? "Top Memory Subjects"
          : ""
    )
    setCurrentQuery(defaultQueries ?? [])
  }

  // Use getters to preserve SolidJS reactivity
  return {
    get data() {
      return query.data ?? null
    },
    get isLoading() {
      return query.isLoading || query.isFetching
    },
    get isError() {
      return query.isError
    },
    get error() {
      return query.error?.message ?? null
    },
    search,
    reset,
    get searchTerm() {
      return searchTerm()
    },
  }
}

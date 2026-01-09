import { useQuery } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetailsV1,
} from "@/api/kg"
import { Memory, searchMemoriesV4 } from "@/api/memories"
import { useAuth } from "./useAuth"

// Query keys for consistent caching
export const memoriesKeys = {
  all: ["memories"] as const,
  search: (
    userID: string,
    queries: string[],
    stripImages: boolean,
    alreadyFoundPairIDs: string[]
  ) =>
    [
      ...memoriesKeys.all,
      "search",
      userID,
      [...queries].sort().join("|"),
      stripImages,
      [...alreadyFoundPairIDs].sort().join("|"),
    ] as const,
  byId: (userID: string, pairID: string) =>
    [...memoriesKeys.all, "byId", userID, pairID] as const,
  pairDetails: (pairIDs: string[]) =>
    ["pair-details", [...pairIDs].sort().join("|")] as const,
  topSubjectsMemories: (
    userID: string,
    subjectTexts: string[],
    fallbackPrompt?: string
  ) =>
    [
      ...memoriesKeys.all,
      "top-subjects",
      userID,
      [...subjectTexts].sort().join("|"),
      fallbackPrompt ?? "",
    ] as const,
}

const ONE_HOUR_MS = 1000 * 60 * 60

interface UseMemoriesSearchOptions {
  stripImages?: boolean
  alreadyFoundPairIDs?: string[]
  enabled?: boolean
}

interface UseMemoriesSearchResult {
  memories: Memory[]
  isLoading: boolean
  isError: boolean
  error: string | null
  refetch: () => void
}

/**
 * Hook to search memories with React Query caching.
 * Results are cached for 1 hour in IndexedDB via the persisted query client.
 *
 * @param queries - Array of search queries
 * @param options - Search options
 */
export function createMemoriesSearch(
  queries: string[],
  options: UseMemoriesSearchOptions = {}
): UseMemoriesSearchResult {
  const { user } = useAuth()
  const {
    stripImages = false,
    alreadyFoundPairIDs = [],
    enabled = true,
  } = options

  const query = useQuery(() => ({
    queryKey: memoriesKeys.search(
      user()?.uid ?? "",
      queries,
      stripImages,
      alreadyFoundPairIDs
    ),
    queryFn: async () => {
      if (!user()?.uid || queries.length === 0) {
        return []
      }

      const result = await searchMemoriesV4(user()!.uid, queries, {
        stripImages,
        alreadyFoundPairIDs,
      })

      if (result.err) {
        throw new Error(result.err)
      }

      return result.ok ?? []
    },
    enabled: enabled && !!user()?.uid && queries.length > 0,
    staleTime: ONE_HOUR_MS,
    gcTime: ONE_HOUR_MS,
  }))

  // Use getters to preserve SolidJS reactivity
  return {
    get memories() {
      return query.data ?? []
    },
    get isLoading() {
      return query.isLoading
    },
    get isError() {
      return query.isError
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch: query.refetch,
  }
}

interface UsePairDetailsResult {
  pairDetails: Record<string, ComprehensivePairDetails>
  isLoading: boolean
  isError: boolean
  error: string | null
}

/**
 * Hook to fetch comprehensive pair details with React Query caching.
 * Results are cached for 1 hour in IndexedDB.
 * Uses GET endpoint for HTTP caching.
 *
 * @param pairIDs - Array of pair IDs to fetch details for
 */
export function usePairDetails(pairIDs: string[]): UsePairDetailsResult {
  const { user } = useAuth()

  const query = useQuery(() => ({
    queryKey: memoriesKeys.pairDetails(pairIDs),
    queryFn: async () => {
      if (!user()?.uid || pairIDs.length === 0) {
        return {}
      }

      const result = await getComprehensivePairDetailsV1({
        userID: user()!.uid,
        pairIDs,
      })

      if (result.err) {
        throw new Error(result.err)
      }

      return result.ok ?? {}
    },
    enabled: !!user()?.uid && pairIDs.length > 0,
    staleTime: ONE_HOUR_MS,
    gcTime: ONE_HOUR_MS,
  }))

  // Use getters to preserve SolidJS reactivity
  return {
    get pairDetails() {
      return query.data ?? {}
    },
    get isLoading() {
      return query.isLoading
    },
    get isError() {
      return query.isError
    },
    get error() {
      return query.error?.message ?? null
    },
  }
}

interface MemoriesWithDetails {
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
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
    queryKey: memoriesKeys.search(user()?.uid ?? "", currentQuery(), false, []),
    queryFn: async (): Promise<MemoriesWithDetails> => {
      if (!user()?.uid || currentQuery().length === 0) {
        return { memories: [], pairDetails: {} }
      }

      const memoriesResult = await searchMemoriesV4(
        user()!.uid,
        currentQuery(),
        {
          stripImages: false,
        }
      )

      let allMemories: Memory[] = []
      if (memoriesResult.ok) {
        allMemories = memoriesResult.ok
      } else if (memoriesResult.err) {
        throw new Error(memoriesResult.err)
      }

      // Collect all pair IDs
      const collectPairIds = (memories: Memory[]): string[] => {
        const ids = new Set<string>()
        const collect = (memory: Memory) => {
          ids.add(memory.id)
          memory.children?.forEach(collect)
        }
        memories.forEach(collect)
        return Array.from(ids)
      }

      const allPairIds = collectPairIds(allMemories)
      let pairDetails: Record<string, ComprehensivePairDetails> = {}

      if (allPairIds.length > 0) {
        const detailsResult = await getComprehensivePairDetailsV1({
          userID: user()!.uid,
          pairIDs: allPairIds,
        })
        if (detailsResult.ok) {
          pairDetails = detailsResult.ok
        }
      }

      return { memories: allMemories, pairDetails }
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

interface TopSubjectsMemoriesData {
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
}

interface UseTopSubjectsMemoriesResult {
  data: TopSubjectsMemoriesData | null
  isLoading: boolean
  isError: boolean
  error: string | null
  refetch: () => void
}

/**
 * Hook to load memories for top subjects with caching.
 * This consolidates the batch load for the Memories Dashboard.
 *
 * IMPORTANT: Pass accessor functions (memos/signals), NOT destructured values.
 * This ensures reactivity when the underlying data changes.
 *
 * @param subjectTextsAccessor - Accessor function returning array of subject texts
 * @param fallbackPromptAccessor - Accessor function returning optional fallback prompt
 */
export function useTopSubjectsMemories(
  subjectTextsAccessor: () => string[],
  fallbackPromptAccessor: () => string | undefined
): UseTopSubjectsMemoriesResult {
  const { user } = useAuth()

  const query = useQuery(() => {
    // Access values inside the reactive context so changes are tracked
    const subjectTexts = subjectTextsAccessor()
    const fallbackPrompt = fallbackPromptAccessor()

    return {
      queryKey: memoriesKeys.topSubjectsMemories(
        user()?.uid ?? "",
        subjectTexts,
        fallbackPrompt
      ),
      queryFn: async (): Promise<TopSubjectsMemoriesData> => {
        if (!user()?.uid || subjectTexts.length === 0) {
          return { memories: [], pairDetails: {} }
        }

        // Batch search for all subjects
        const memoriesResult = await searchMemoriesV4(
          user()!.uid,
          subjectTexts,
          {
            stripImages: false,
          }
        )

        let allMemories: Memory[] = []
        if (memoriesResult.ok) {
          allMemories = memoriesResult.ok
        } else if (memoriesResult.err) {
          console.warn("Failed to load memories:", memoriesResult.err)
        }

        // Fallback search if not enough results
        if (allMemories.length < 5 && fallbackPrompt) {
          const fallbackResult = await searchMemoriesV4(
            user()!.uid,
            [fallbackPrompt],
            {
              stripImages: false,
              alreadyFoundPairIDs: allMemories.map((m) => m.id),
            }
          )

          if (fallbackResult.ok) {
            allMemories = [...allMemories, ...fallbackResult.ok]
          }
        }

        // Collect all pair IDs for details fetch
        const collectPairIds = (memories: Memory[]): string[] => {
          const ids = new Set<string>()
          const collect = (memory: Memory) => {
            ids.add(memory.id)
            memory.children?.forEach(collect)
          }
          memories.forEach(collect)
          return Array.from(ids)
        }

        const allPairIds = collectPairIds(allMemories)
        let pairDetails: Record<string, ComprehensivePairDetails> = {}

        if (allPairIds.length > 0) {
          const detailsResult = await getComprehensivePairDetailsV1({
            userID: user()!.uid,
            pairIDs: allPairIds,
          })
          if (detailsResult.ok) {
            pairDetails = detailsResult.ok
          }
        }

        return { memories: allMemories, pairDetails }
      },
      enabled: !!user()?.uid && subjectTexts.length > 0,
      staleTime: ONE_HOUR_MS,
      gcTime: ONE_HOUR_MS,
    }
  })

  // Use getters to preserve SolidJS reactivity
  return {
    get data() {
      return query.data ?? null
    },
    get isLoading() {
      return query.isLoading
    },
    get isError() {
      return query.isError
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch: query.refetch,
  }
}

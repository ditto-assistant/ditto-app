import { useQuery } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { ComprehensivePairDetails } from "@/api/kg"
import { Memory, searchMemoriesWithDetails } from "@/api/memories"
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
  // Use subject IDs for cache key stability (IDs don't change when subjects are renamed)
  topSubjectsMemories: (
    userID: string,
    subjectIds: string[],
    hasFallback: boolean
  ) =>
    [
      ...memoriesKeys.all,
      "top-subjects",
      userID,
      [...subjectIds].sort().join("|"),
      hasFallback ? "with-fallback" : "no-fallback",
    ] as const,
}

const ONE_HOUR_MS = 1000 * 60 * 60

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
    queryKey: memoriesKeys.search(user()?.uid ?? "", currentQuery()),
    queryFn: async (): Promise<MemoriesWithDetails> => {
      if (!user()?.uid || currentQuery().length === 0) {
        return { memories: [], pairDetails: {} }
      }

      // Single combined API call - no waterfall
      const result = await searchMemoriesWithDetails(
        user()!.uid,
        currentQuery(),
        { stripImages: false }
      )

      if (result.err) {
        throw new Error(result.err)
      }

      if (!result.ok) {
        return { memories: [], pairDetails: {} }
      }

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

interface SubjectForMemories {
  id: string
  subjectText: string
}

/**
 * Hook to load memories for top subjects with caching.
 * This consolidates the batch load for the Memories Dashboard.
 *
 * IMPORTANT: Pass accessor functions (memos/signals), NOT destructured values.
 * This ensures reactivity when the underlying data changes.
 *
 * The query key uses subject IDs (stable) so renaming a subject doesn't
 * invalidate the cache and trigger an expensive refetch.
 *
 * @param subjectsAccessor - Accessor function returning array of subjects with id and text
 * @param fallbackPromptAccessor - Accessor function returning optional fallback prompt
 */
export function useTopSubjectsMemories(
  subjectsAccessor: () => SubjectForMemories[],
  fallbackPromptAccessor: () => string | undefined
): UseTopSubjectsMemoriesResult {
  const { user } = useAuth()

  const query = useQuery(() => {
    // Access values inside the reactive context so changes are tracked
    const subjects = subjectsAccessor()
    const fallbackPrompt = fallbackPromptAccessor()

    // Use IDs for cache key (stable), texts for API call
    const subjectIds = subjects.map((s) => s.id)
    const subjectTexts = subjects.map((s) => s.subjectText)

    return {
      queryKey: memoriesKeys.topSubjectsMemories(
        user()?.uid ?? "",
        subjectIds,
        !!fallbackPrompt
      ),
      queryFn: async (): Promise<TopSubjectsMemoriesData> => {
        if (!user()?.uid || subjectTexts.length === 0) {
          return { memories: [], pairDetails: {} }
        }

        // Single combined API call for batch search
        const result = await searchMemoriesWithDetails(
          user()!.uid,
          subjectTexts,
          { stripImages: false }
        )

        let allMemories: Memory[] = []
        let pairDetails: Record<string, ComprehensivePairDetails> = {}

        if (result.ok) {
          allMemories = result.ok.memories
          pairDetails = result.ok.details
        } else if (result.err) {
          console.warn("Failed to load memories:", result.err)
        }

        // Fallback search if not enough results
        if (allMemories.length < 5 && fallbackPrompt) {
          const fallbackResult = await searchMemoriesWithDetails(
            user()!.uid,
            [fallbackPrompt],
            {
              stripImages: false,
              alreadyFoundPairIDs: allMemories.map((m) => m.id),
            }
          )

          if (fallbackResult.ok) {
            allMemories = [...allMemories, ...fallbackResult.ok.memories]
            // Merge pair details
            pairDetails = { ...pairDetails, ...fallbackResult.ok.details }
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

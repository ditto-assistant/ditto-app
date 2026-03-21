import { createStore } from "solid-js/store"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetails,
  getPairIdsBySubjectId,
  searchSubjects,
} from "@/api/kg"
import {
  ExternalMemory,
  Memory,
  searchMemoriesWithDetails,
} from "@/api/memories"
import { Subject } from "@/types/common"
import { useAuth } from "./useAuth"

interface UnifiedSearchState {
  isSearching: boolean
  searchTerm: string | null
  subjects: Subject[]
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}

interface UnifiedSearchResult {
  subjects: Subject[]
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  isSearching: boolean
  searchTerm: string | null
  error: string | null
  search: (term: string) => Promise<void>
  clear: () => void
}

/**
 * Build lightweight Memory objects from comprehensive pair details.
 * Mirrors the approach in useSubjectMemories.
 */
function memoriesFromPairDetails(
  pairIds: string[],
  details: Record<string, ComprehensivePairDetails>
): Memory[] {
  return pairIds
    .map((pairId) => {
      const detail = details[pairId]
      if (!detail) return null
      const prompt =
        detail.title && detail.title !== "Memory Pair"
          ? detail.title
          : detail.subjects?.length > 0
            ? detail.subjects.map((s) => s.subjectText).join(", ")
            : "Memory"
      const response = detail.description || ""
      return {
        id: pairId,
        timestamp: detail.timestamp ? new Date(detail.timestamp) : new Date(),
        input: [{ type: "text" as const, content: prompt }],
        output: [{ type: "text" as const, content: response }],
        _synthetic: true,
      } as Memory & { _synthetic: boolean }
    })
    .filter((m): m is Memory => m !== null)
}

/**
 * Hook that performs unified search across both subjects and memories.
 *
 * Strategy:
 * 1. Search subjects (semantic, works well) and memories (keyword) in parallel
 * 2. Use matching subjects to find their linked pair IDs
 * 3. Fetch comprehensive details for those pairs
 * 4. Merge subject-linked memories with direct search results (deduped)
 *
 * This ensures that even if the memory search endpoint returns generic results,
 * we still surface relevant memories through the subject graph.
 */
export function useUnifiedMemorySearch(): UnifiedSearchResult {
  const { user } = useAuth()

  const [state, setState] = createStore<UnifiedSearchState>({
    isSearching: false,
    searchTerm: null,
    subjects: [],
    memories: [],
    externalMemories: [],
    pairDetails: {},
    error: null,
  })

  const search = async (term: string) => {
    if (!user()?.uid || !term.trim()) return

    setState({
      isSearching: true,
      searchTerm: term,
      error: null,
    })

    try {
      // Phase 1: Search subjects and memories in parallel
      const [subjectsResult, memoriesResult] = await Promise.allSettled([
        searchSubjects({ query: term.trim(), topK: 10, minSimilarity: 0.1 }),
        searchMemoriesWithDetails([term.trim()]),
      ])

      const subjects: Subject[] =
        subjectsResult.status === "fulfilled" && subjectsResult.value.ok
          ? subjectsResult.value.ok.results
          : []

      const directMemories: Memory[] =
        memoriesResult.status === "fulfilled"
          ? memoriesResult.value.memories
          : []

      const externalMemories: ExternalMemory[] =
        memoriesResult.status === "fulfilled"
          ? (memoriesResult.value.externalMemories ?? [])
          : []

      let pairDetails: Record<string, ComprehensivePairDetails> =
        memoriesResult.status === "fulfilled"
          ? memoriesResult.value.details
          : {}

      // Phase 2: Use matching subjects to find linked memories
      // Take up to 5 top subjects to avoid too many API calls
      const topMatchedSubjects = subjects.filter((s) => s.id).slice(0, 5)

      let subjectLinkedMemories: Memory[] = []

      if (topMatchedSubjects.length > 0) {
        // Fetch pair IDs for all matching subjects in parallel
        const pairIdResults = await Promise.allSettled(
          topMatchedSubjects.map((s) => getPairIdsBySubjectId(s.id))
        )

        // Collect all unique pair IDs, excluding ones we already have
        const existingPairIds = new Set(directMemories.map((m) => m.id))
        const newPairIds = new Set<string>()

        pairIdResults.forEach((result) => {
          if (result.status === "fulfilled" && result.value.ok) {
            result.value.ok.pairIds.forEach((id) => {
              if (!existingPairIds.has(id)) {
                newPairIds.add(id)
              }
            })
          }
        })

        // Fetch details for subject-linked pairs (up to 20)
        const pairIdsToFetch = Array.from(newPairIds).slice(0, 20)
        if (pairIdsToFetch.length > 0) {
          const detailsResult = await getComprehensivePairDetails({
            pairIDs: pairIdsToFetch,
          })
          if (detailsResult.ok) {
            // Merge new details into existing
            pairDetails = { ...pairDetails, ...detailsResult.ok }
            // Build Memory objects from subject-linked pairs
            subjectLinkedMemories = memoriesFromPairDetails(
              pairIdsToFetch,
              detailsResult.ok
            )
          }
        }
      }

      // Phase 3: Merge and deduplicate memories
      // Subject-linked memories go first (more relevant via subject graph),
      // then direct search results
      const seenIds = new Set<string>()
      const mergedMemories: Memory[] = []

      for (const memory of [...subjectLinkedMemories, ...directMemories]) {
        if (!seenIds.has(memory.id)) {
          seenIds.add(memory.id)
          mergedMemories.push(memory)
        }
      }

      const hasError =
        subjectsResult.status === "rejected" &&
        memoriesResult.status === "rejected"

      setState({
        isSearching: false,
        searchTerm: term,
        subjects,
        memories: mergedMemories,
        externalMemories,
        pairDetails,
        error: hasError ? "Search failed. Please try again." : null,
      })
    } catch (error) {
      console.error("Unified search error:", error)
      setState({
        isSearching: false,
        error:
          error instanceof Error
            ? error.message
            : "Search failed. Please try again.",
      })
    }
  }

  const clear = () => {
    setState({
      isSearching: false,
      searchTerm: null,
      subjects: [],
      memories: [],
      externalMemories: [],
      pairDetails: {},
      error: null,
    })
  }

  return {
    get subjects() {
      return state.subjects
    },
    get memories() {
      return state.memories
    },
    get externalMemories() {
      return state.externalMemories
    },
    get pairDetails() {
      return state.pairDetails
    },
    get isSearching() {
      return state.isSearching
    },
    get searchTerm() {
      return state.searchTerm
    },
    get error() {
      return state.error
    },
    search,
    clear,
  }
}

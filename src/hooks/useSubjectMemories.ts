import { createStore } from "solid-js/store"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetails,
  getPairIdsBySubjectId,
} from "@/api/kg"
import {
  ExternalMemory,
  getMemoryById,
  Memory,
  searchMemoriesWithDetails,
} from "@/api/memories"
import { useAuth } from "./useAuth"

interface SubjectMemoriesState {
  isLoading: boolean
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}

export interface SubjectMemoriesResult {
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  isLoading: boolean
  error: string | null
  fetch: (subjectText: string, subjectId?: string) => Promise<void>
}

/**
 * Hook to fetch memories linked to a specific subject.
 * Uses a two-step approach when subjectId is available:
 * 1. Get all pair IDs for the subject via getPairIdsBySubjectId
 * 2. Get comprehensive pair details for those pairs
 * 3. Fetch full memory content by pair IDs
 *
 * Falls back to semantic search when only subjectText is available.
 */
export function useSubjectMemories(): SubjectMemoriesResult {
  const { user } = useAuth()

  const [state, setState] = createStore<SubjectMemoriesState>({
    isLoading: false,
    memories: [],
    externalMemories: [],
    pairDetails: {},
    error: null,
  })

  const fetch = async (subjectText: string, subjectId?: string) => {
    if (!user()?.uid || !subjectText.trim()) return

    setState({
      isLoading: true,
      error: null,
    })

    try {
      // If we have a subject ID, use the pair-based approach for complete results
      if (subjectId) {
        const pairResult = await getPairIdsBySubjectId(subjectId)
        if (pairResult.ok && pairResult.ok.pairIds.length > 0) {
          const pairIds = pairResult.ok.pairIds

          // Fetch pair details and memories in parallel
          const [detailsResult, memoriesResult] = await Promise.all([
            getComprehensivePairDetails({ pairIDs: pairIds }),
            getMemoryById(pairIds.join(","), { stripImages: true }).catch(
              () => [] as Memory[]
            ),
          ])

          const details: Record<string, ComprehensivePairDetails> =
            detailsResult.ok || {}
          const memories = Array.isArray(memoriesResult) ? memoriesResult : []

          setState({
            isLoading: false,
            memories,
            externalMemories: [],
            pairDetails: details,
            error: null,
          })
          return
        }
      }

      // Fallback: semantic search by subject text
      const result = await searchMemoriesWithDetails([subjectText.trim()])
      setState({
        isLoading: false,
        memories: result.memories,
        externalMemories: result.externalMemories ?? [],
        pairDetails: result.details,
        error: null,
      })
    } catch (error) {
      console.error("Error fetching subject memories:", error)
      setState({
        isLoading: false,
        error:
          error instanceof Error ? error.message : "Failed to load memories",
      })
    }
  }

  return {
    get memories() {
      return state.memories
    },
    get externalMemories() {
      return state.externalMemories
    },
    get pairDetails() {
      return state.pairDetails
    },
    get isLoading() {
      return state.isLoading
    },
    get error() {
      return state.error
    },
    fetch,
  }
}

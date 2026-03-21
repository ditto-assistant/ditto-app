import { createStore } from "solid-js/store"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetails,
  getPairIdsBySubjectId,
} from "@/api/kg"
import {
  ExternalMemory,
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
 * Build lightweight Memory objects from pair details.
 * Uses title (prompt summary) and description (response summary) from
 * the pre-computed pair details. Falls back to subject tags if no summary.
 */
function memoriesFromPairDetails(
  pairIds: string[],
  details: Record<string, ComprehensivePairDetails>
): Memory[] {
  return pairIds
    .map((pairId) => {
      const detail = details[pairId]
      if (!detail) return null
      // Use title as prompt, fall back to subject tags if title is generic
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
 * Hook to fetch memories linked to a specific subject.
 * When subjectId is available, uses pair-based approach for complete results:
 * 1. Get all pair IDs for the subject
 * 2. Get comprehensive pair details (has title, description, timestamp, subjects)
 * 3. Build lightweight Memory objects from details
 *
 * Falls back to semantic search when no subjectId.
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

    setState({ isLoading: true, error: null })

    try {
      // If we have a subject ID, use pair-based approach for complete results
      if (subjectId) {
        const pairResult = await getPairIdsBySubjectId(subjectId)
        if (pairResult.ok && pairResult.ok.pairIds.length > 0) {
          const pairIds = pairResult.ok.pairIds
          const detailsResult = await getComprehensivePairDetails({
            pairIDs: pairIds,
          })
          const details: Record<string, ComprehensivePairDetails> =
            detailsResult.ok || {}
          const memories = memoriesFromPairDetails(pairIds, details)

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

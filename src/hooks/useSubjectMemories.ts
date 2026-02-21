import { createStore } from "solid-js/store"
import { ComprehensivePairDetails } from "@/api/kg"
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
  fetch: (subjectText: string) => Promise<void>
}

/**
 * Hook to fetch memories linked to a specific subject.
 * Used by SubjectProfileView to show memories under a subject.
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

  const fetch = async (subjectText: string) => {
    if (!user()?.uid || !subjectText.trim()) return

    setState({
      isLoading: true,
      error: null,
    })

    try {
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

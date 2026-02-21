import { createStore } from "solid-js/store"
import { ComprehensivePairDetails, searchSubjects } from "@/api/kg"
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

export interface UnifiedSearchResult {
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
 * Hook that performs unified search across both subjects and memories in parallel.
 * Calls searchSubjects() and searchMemoriesWithDetails() via Promise.allSettled.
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

    const [subjectsResult, memoriesResult] = await Promise.allSettled([
      searchSubjects({ query: term.trim(), topK: 10, minSimilarity: 0.1 }),
      searchMemoriesWithDetails([term.trim()]),
    ])

    const subjects: Subject[] =
      subjectsResult.status === "fulfilled" && subjectsResult.value.ok
        ? subjectsResult.value.ok.results
        : []

    const memories: Memory[] =
      memoriesResult.status === "fulfilled" ? memoriesResult.value.memories : []

    const externalMemories: ExternalMemory[] =
      memoriesResult.status === "fulfilled"
        ? (memoriesResult.value.externalMemories ?? [])
        : []

    const pairDetails: Record<string, ComprehensivePairDetails> =
      memoriesResult.status === "fulfilled" ? memoriesResult.value.details : {}

    const hasError =
      subjectsResult.status === "rejected" &&
      memoriesResult.status === "rejected"

    setState({
      isSearching: false,
      searchTerm: term,
      subjects,
      memories,
      externalMemories,
      pairDetails,
      error: hasError ? "Search failed. Please try again." : null,
    })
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

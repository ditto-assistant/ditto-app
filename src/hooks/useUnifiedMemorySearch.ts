import { createEffect, on } from "solid-js"
import { createStore } from "solid-js/store"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetails,
  getPairIdsBySubjectId,
  searchSubjects,
} from "@/api/kg"
import {
  ExternalMemory,
  getMemoryById,
  Memory,
  searchMemoriesWithDetails,
} from "@/api/memories"
import { Subject } from "@/types/common"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"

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

type SearchSnapshot = Pick<
  UnifiedSearchState,
  "subjects" | "memories" | "externalMemories" | "pairDetails" | "error"
>

interface RecentSearch {
  snapshot: SearchSnapshot
  savedAt: number
}

const RECENT_SEARCH_LIMIT = 8
const RECENT_SEARCH_TTL = 30_000

function createRecentSearches() {
  const entries = new Map<string, RecentSearch>()
  const keyFor = (userId: string, term: string) =>
    JSON.stringify([userId, term.trim()])

  return {
    read(userId: string, term: string): SearchSnapshot | undefined {
      const key = keyFor(userId, term)
      const entry = entries.get(key)
      if (!entry) return undefined
      if (Date.now() - entry.savedAt >= RECENT_SEARCH_TTL) {
        entries.delete(key)
        return undefined
      }

      // Move a reused entry to the end without extending its freshness window.
      entries.delete(key)
      entries.set(key, entry)
      return entry.snapshot
    },
    write(userId: string, term: string, snapshot: SearchSnapshot) {
      const key = keyFor(userId, term)
      entries.delete(key)
      entries.set(key, { snapshot, savedAt: Date.now() })
      while (entries.size > RECENT_SEARCH_LIMIT) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
    },
  }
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
  const recentSearches = createRecentSearches()

  const [state, setState] = createStore<UnifiedSearchState>({
    isSearching: false,
    searchTerm: null,
    subjects: [],
    memories: [],
    externalMemories: [],
    pairDetails: {},
    error: null,
  })

  // Monotonically-increasing token to discard results from stale searches.
  // When the graph switches mid-flight a new search is kicked off; without this
  // guard whichever request resolves LAST would win and could display the wrong
  // graph's results.
  // Resolved kg_id so search scopes to the graph OWNER's namespace on shared/
  // transferred graphs (v4 search endpoints are owner/ACL-aware). "" = main.
  const activeKgID = useActiveGraphKgID()
  let searchSeq = 0

  const search = async (term: string) => {
    const userId = user()?.uid
    if (!userId || !term.trim()) return

    // Capture the active graph alias ONCE so every downstream call in this
    // search scopes to the same KG, even if the user switches mid-flight.
    const kg = activeKgID()
    if (kg === undefined) {
      setState({
        isSearching: false,
        searchTerm: term,
        subjects: [],
        memories: [],
        externalMemories: [],
        pairDetails: {},
        error: "Workspace is unavailable",
      })
      return
    }

    const recent = recentSearches.read(userId, term)
    if (recent) {
      setState({ ...recent, isSearching: false, searchTerm: term })
      return
    }

    // Claim a sequence number for this invocation; every setState below bails
    // if a newer search has since started.
    const seq = ++searchSeq

    setState({
      isSearching: true,
      searchTerm: term,
      error: null,
    })

    try {
      // Phase 1: Search subjects and memories in parallel
      const [subjectsResult, memoriesResult] = await Promise.allSettled([
        searchSubjects({
          query: term.trim(),
          topK: 10,
          minSimilarity: 0.1,
          kg,
        }),
        searchMemoriesWithDetails([term.trim()], { kg }),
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
          topMatchedSubjects.map((s) => getPairIdsBySubjectId(s.id, kg))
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

        // Fetch real memory content for subject-linked pairs (up to 10)
        const pairIdsToFetch = Array.from(newPairIds).slice(0, 10)
        if (pairIdsToFetch.length > 0) {
          // Fetch pair details for metadata (subjects, timestamps)
          const detailsResult = await getComprehensivePairDetails({
            pairIDs: pairIdsToFetch,
            kg,
          })
          if (detailsResult.ok) {
            pairDetails = { ...pairDetails, ...detailsResult.ok }
          }

          // Fetch real memory content in parallel
          const memoryResults = await Promise.allSettled(
            pairIdsToFetch.map((id) => getMemoryById(id, { kg }))
          )
          memoryResults.forEach((result) => {
            if (result.status === "fulfilled" && result.value?.length > 0) {
              subjectLinkedMemories.push(result.value[0])
            }
          })
        }
      }

      // Phase 3: Merge and deduplicate memories
      // Direct search results go first (they have real prompt/response content),
      // then subject-linked memories (synthetic, with summary previews)
      const seenIds = new Set<string>()
      const mergedMemories: Memory[] = []

      for (const memory of [...directMemories, ...subjectLinkedMemories]) {
        if (!seenIds.has(memory.id)) {
          seenIds.add(memory.id)
          mergedMemories.push(memory)
        }
      }

      const hasError =
        subjectsResult.status === "rejected" &&
        memoriesResult.status === "rejected"

      // A newer search superseded this one (e.g. graph switched mid-flight);
      // discard these results so the latest invocation's state wins.
      if (seq !== searchSeq) return

      const snapshot: SearchSnapshot = {
        subjects,
        memories: mergedMemories,
        externalMemories,
        pairDetails,
        error: hasError ? "Search failed. Please try again." : null,
      }
      if (!hasError) recentSearches.write(userId, term, snapshot)
      setState({ ...snapshot, isSearching: false, searchTerm: term })
    } catch (error) {
      console.error("Unified search error:", error)
      // Don't clobber the latest invocation's state with a stale error.
      if (seq !== searchSeq) return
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
    // Closing or clearing search also retires requests still in flight.
    searchSeq++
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

  // Re-run the in-flight search when the active graph changes so results always
  // reflect the currently-selected KG. Deferred so it doesn't fire on mount.
  createEffect(
    on(
      activeKgID,
      () => {
        const term = state.searchTerm
        if (term?.trim()) {
          void search(term)
        }
      },
      { defer: true }
    )
  )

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

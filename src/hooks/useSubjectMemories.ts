import { createStore } from "solid-js/store"
import {
  getSubjectMemoriesPage,
  SubjectMemoriesOrderBy,
  SubjectMemoriesOrderDirection,
  SubjectMemoriesPage,
  SubjectMemoryPairDetails,
} from "@/api/v5/subjectMemories"
import {
  ExternalMemory,
  Memory,
  searchMemoriesWithDetails,
} from "@/api/memories"
import type { ComprehensivePairDetails } from "@/api/kg"
import { useAuth } from "./useAuth"

const SUBJECT_MEMORIES_PAGE_SIZE = 10

interface SubjectMemoriesState {
  currentSubjectId?: string
  currentSubjectText?: string
  error: string | null
  externalMemories: ExternalMemory[]
  hasMore: boolean
  isLoading: boolean
  isLoadingMore: boolean
  memories: Memory[]
  nextPage: number
  orderBy: SubjectMemoriesOrderBy
  orderDirection: SubjectMemoriesOrderDirection
  pageSize: number
  pairDetails: Record<string, SubjectMemoryPairDetails>
}

export interface SubjectMemoriesResult {
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, SubjectMemoryPairDetails>
  isLoading: boolean
  isLoadingMore: boolean
  hasMore: boolean
  error: string | null
  fetch: (
    subjectText: string,
    subjectId?: string,
    options?: {
      orderBy?: SubjectMemoriesOrderBy
      direction?: SubjectMemoriesOrderDirection
    }
  ) => Promise<void>
  fetchNextPage: () => Promise<void>
}

function appendPage(
  page: SubjectMemoriesPage,
  state: SubjectMemoriesState
): Pick<
  SubjectMemoriesState,
  "memories" | "pairDetails" | "hasMore" | "nextPage" | "pageSize"
> {
  const pageDetails = Object.fromEntries(
    page.items.map((item) => [item.memory.id, item.details])
  )

  return {
    memories: [...state.memories, ...page.items.map((item) => item.memory)],
    pairDetails: {
      ...state.pairDetails,
      ...pageDetails,
    },
    hasMore: page.items.length >= page.pageSize,
    nextPage: page.nextPage,
    pageSize: page.pageSize,
  }
}

function toSubjectMemoryPairDetails(
  detail: ComprehensivePairDetails
): SubjectMemoryPairDetails {
  return {
    id: detail.id,
    title: detail.title,
    description: detail.description,
    source: null,
    sourceContext: null,
    timestamp: detail.timestamp ?? "",
    timestampFormatted: detail.timestampFormatted,
    subjects: detail.subjects.map((subject) => ({
      id: subject.id,
      subjectText: subject.subjectText,
      description: subject.description ?? null,
    })),
  }
}

/**
 * Hook to fetch memories linked to a specific subject.
 *
 * When a subject ID is available, uses the v5 paginated subject memories endpoint.
 * Falls back to semantic search when no subject ID is available.
 */
export function useSubjectMemories(): SubjectMemoriesResult {
  const { user } = useAuth()

  const [state, setState] = createStore<SubjectMemoriesState>({
    currentSubjectId: undefined,
    currentSubjectText: undefined,
    error: null,
    externalMemories: [],
    hasMore: false,
    isLoading: false,
    isLoadingMore: false,
    memories: [],
    nextPage: 2,
    orderBy: "timestamp",
    orderDirection: "desc",
    pageSize: SUBJECT_MEMORIES_PAGE_SIZE,
    pairDetails: {},
  })

  const fetch = async (
    subjectText: string,
    subjectId?: string,
    options?: {
      orderBy?: SubjectMemoriesOrderBy
      direction?: SubjectMemoriesOrderDirection
    }
  ) => {
    if (!user()?.uid || !subjectText.trim()) return

    const orderBy = options?.orderBy ?? "timestamp"
    const orderDirection = options?.direction ?? "desc"

    setState({
      currentSubjectId: subjectId,
      currentSubjectText: subjectText,
      error: null,
      externalMemories: [],
      hasMore: false,
      isLoading: true,
      isLoadingMore: false,
      memories: [],
      nextPage: 2,
      orderBy,
      orderDirection,
      pageSize: SUBJECT_MEMORIES_PAGE_SIZE,
      pairDetails: {},
    })

    try {
      if (subjectId) {
        const result = await getSubjectMemoriesPage({
          page: 1,
          pageSize: SUBJECT_MEMORIES_PAGE_SIZE,
          subjectId,
          orderBy,
          direction: orderDirection,
        })

        if (result.err) {
          throw new Error(result.err)
        }

        const page = result.ok
        if (!page) {
          throw new Error("Failed to load subject memories")
        }

        setState({
          ...appendPage(page, {
            ...state,
            memories: [],
            pairDetails: {},
          }),
          currentSubjectId: subjectId,
          currentSubjectText: subjectText,
          error: null,
          externalMemories: [],
          isLoading: false,
          isLoadingMore: false,
        })
        return
      }

      const result = await searchMemoriesWithDetails([subjectText.trim()])
      const pairDetails = Object.fromEntries(
        Object.entries(result.details).map(([pairId, detail]) => [
          pairId,
          toSubjectMemoryPairDetails(detail),
        ])
      )

      setState({
        currentSubjectId: undefined,
        currentSubjectText: subjectText,
        error: null,
        externalMemories: result.externalMemories ?? [],
        hasMore: false,
        isLoading: false,
        isLoadingMore: false,
        memories: result.memories,
        nextPage: 2,
        pageSize: SUBJECT_MEMORIES_PAGE_SIZE,
        pairDetails,
      })
    } catch (error) {
      console.error("Error fetching subject memories:", error)
      setState({
        isLoading: false,
        isLoadingMore: false,
        error:
          error instanceof Error ? error.message : "Failed to load memories",
      })
    }
  }

  const fetchNextPage = async () => {
    if (
      !state.currentSubjectId ||
      !user()?.uid ||
      !state.hasMore ||
      state.isLoading ||
      state.isLoadingMore
    ) {
      return
    }

    setState({ error: null, isLoadingMore: true })

    try {
      const result = await getSubjectMemoriesPage({
        page: state.nextPage,
        pageSize: state.pageSize,
        subjectId: state.currentSubjectId,
        orderBy: state.orderBy,
        direction: state.orderDirection,
      })

      if (result.err) {
        throw new Error(result.err)
      }

      const page = result.ok
      if (!page) {
        throw new Error("Failed to load subject memories")
      }

      setState({
        ...appendPage(page, state),
        error: null,
        isLoadingMore: false,
      })
    } catch (error) {
      console.error("Error fetching more subject memories:", error)
      setState({
        error:
          error instanceof Error ? error.message : "Failed to load memories",
        isLoadingMore: false,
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
    get isLoadingMore() {
      return state.isLoadingMore
    },
    get hasMore() {
      return state.hasMore
    },
    get error() {
      return state.error
    },
    fetch,
    fetchNextPage,
  }
}

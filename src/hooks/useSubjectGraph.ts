import { useQuery } from "@tanstack/solid-query"
import { GraphSubject, getSubjectById } from "@/api/kg"
import {
  getMemoryById,
  getTopMemorySubjects,
  GraphSubject as MemGraphSubject,
  Memory,
  TopMemorySubjectsResponse,
} from "@/api/memories"
import { Subject } from "@/types/common"
import { useAuth } from "./useAuth"

// Query keys for consistent caching
export const subjectGraphKeys = {
  all: ["subject-graph"] as const,
  graph: (userID: string, limit: number) =>
    [...subjectGraphKeys.all, "data", userID, limit] as const,
  subject: (userID: string, subjectId: string) =>
    [...subjectGraphKeys.all, "subject", userID, subjectId] as const,
  memory: (userID: string, pairId: string) =>
    [...subjectGraphKeys.all, "memory", userID, pairId] as const,
}

const TEN_MINUTES_MS = 1000 * 60 * 10

interface UseSubjectGraphResult {
  data: TopMemorySubjectsResponse | null
  isLoading: boolean
  isError: boolean
  error: string | null
  refetch: () => void
}

/**
 * Hook to fetch full graph data for the memory network.
 * Returns full Memory objects, pair details with subjects, and top subjects.
 * This returns complete content so users can click on memory nodes and see full data.
 *
 * @param limit - Max subjects to include (default 7, max 15)
 */
export function useSubjectGraph(limit = 7): UseSubjectGraphResult {
  const { user } = useAuth()

  const query = useQuery(() => ({
    queryKey: subjectGraphKeys.graph(user()?.uid ?? "", limit),
    queryFn: async (): Promise<TopMemorySubjectsResponse> => {
      if (!user()?.uid) {
        return { memories: [], details: {}, subjects: [] }
      }

      const result = await getTopMemorySubjects(user()!.uid, { limit })

      if (result.err) {
        throw new Error(result.err)
      }

      return result.ok ?? { memories: [], details: {}, subjects: [] }
    },
    enabled: !!user()?.uid,
    staleTime: TEN_MINUTES_MS,
    gcTime: TEN_MINUTES_MS,
  }))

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

interface UseSubjectByIdResult {
  data: Subject | null
  isLoading: boolean
  isError: boolean
  error: string | null
}

/**
 * Hook to fetch a single subject by ID.
 * Used for lazy loading full subject details when user taps a node.
 *
 * @param subjectId - The subject UUID to fetch (null to disable)
 */
export function useSubjectById(
  subjectId: () => string | null
): UseSubjectByIdResult {
  const { user } = useAuth()

  const query = useQuery(() => ({
    queryKey: subjectGraphKeys.subject(user()?.uid ?? "", subjectId() ?? ""),
    queryFn: async (): Promise<Subject | null> => {
      const id = subjectId()
      if (!user()?.uid || !id) {
        return null
      }

      const result = await getSubjectById({
        userID: user()!.uid,
        subjectId: id,
      })

      if (result.err) {
        throw new Error(result.err)
      }

      return result.ok ?? null
    },
    enabled: !!user()?.uid && !!subjectId(),
    staleTime: TEN_MINUTES_MS,
    gcTime: TEN_MINUTES_MS,
  }))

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
  }
}

interface UseMemoryByIdResult {
  data: Memory[] | null
  isLoading: boolean
  isError: boolean
  error: string | null
}

/**
 * Hook to fetch a single memory by pair ID.
 * Used for lazy loading full memory content when user taps a node.
 *
 * @param pairId - The Firestore pair ID to fetch (null to disable)
 */
export function useMemoryById(
  pairId: () => string | null
): UseMemoryByIdResult {
  const { user } = useAuth()

  const query = useQuery(() => ({
    queryKey: subjectGraphKeys.memory(user()?.uid ?? "", pairId() ?? ""),
    queryFn: async (): Promise<Memory[] | null> => {
      const id = pairId()
      if (!user()?.uid || !id) {
        return null
      }

      const result = await getMemoryById(user()!.uid, id, {
        stripImages: false,
      })

      if (result.err) {
        throw new Error(result.err)
      }

      return result.ok ?? null
    },
    enabled: !!user()?.uid && !!pairId(),
    staleTime: TEN_MINUTES_MS,
    gcTime: TEN_MINUTES_MS,
  }))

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
  }
}

// Re-export types for convenience
export type { GraphSubject, TopMemorySubjectsResponse }

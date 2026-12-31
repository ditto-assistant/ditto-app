import { queryData } from "@/lib/queryData"
import { useInfiniteQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect } from "solid-js"
import { getTopSubjects } from "@/api/kg"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { Subject } from "@/types/common"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { subjectsUnlocked } from "@/lib/subjectUnlock"

const FIVE_MINUTES_MS = 1000 * 60 * 5
const PAGE_SIZE = 15

interface TopSubjectsResult {
  /** All loaded subjects (flattened from all pages) */
  subjects: () => Subject[]
  /** Just the first page (top 15) for AI context */
  topSubjects: () => Subject[]
  /** Total count of all key subjects (from API metadata) */
  totalCount: () => number
  /** Whether the initial load is in progress (fetching with no cache) */
  isLoading: () => boolean
  /** Whether query is pending (no data yet, including when disabled/waiting for auth) */
  isPending: () => boolean
  /** Whether fetching more pages */
  isFetchingNextPage: () => boolean
  /** Whether there are more pages to fetch */
  hasNextPage: () => boolean
  /** Fetch the next page of subjects */
  fetchNextPage: () => void
  /** Error message if any */
  error: () => string | null
  /** Refetch the subjects */
  refetch: () => Promise<unknown>
  /** Update a subject in the cache without refetching */
  updateSubjectInCache: (
    subjectId: string,
    updates: Partial<Pick<Subject, "subjectText" | "description">>
  ) => void
}

/**
 * Single source of truth for top subjects.
 * Uses infinite query for pagination support.
 * Both the sidebar list and AI context derive from this.
 */
export function useTopSubjects(
  options: {
    /**
     * Include hidden subjects. Only the Memories subject list, which owns the
     * "Show hidden" toggle, passes this; pickers elsewhere never show them.
     */
    includeHidden?: () => boolean
    /**
     * Optional gate to defer prefetching top subjects until after first paint
     * or until a disclosure is opened. Defaults to enabled.
     */
    enabled?: () => boolean
  } = {}
): TopSubjectsResult {
  const includeHidden = () => options.includeHidden?.() ?? false
  const isEnabled = () => options.enabled?.() ?? true
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Scope to the RESOLVED kg_id (app_<appID>_<ownerUid> / "" for main), NOT the
  // short ?graph= alias — the alias only resolves to the caller's own namespace,
  // so subjects living under a transferred/company graph's ORIGINAL owner would
  // come back empty. See useAtlasStatus for the full rationale.
  const activeKgID = useActiveGraphKgID()

  const query = useInfiniteQuery(() => ({
    // The list changes with "show hidden" and with the unlock state, so both
    // are part of the key (and never served from another state's cache).
    queryKey: [
      "top-subjects",
      user()?.uid,
      activeKgID(),
      includeHidden(),
      subjectsUnlocked(),
    ],
    queryFn: async ({ pageParam = 0 }) => {
      if (!user()?.uid) {
        return {
          results: [] as Subject[],
          nextOffset: null,
          totalCount: 0,
        }
      }
      const kg = activeKgID()
      if (kg === undefined) {
        return { results: [] as Subject[], nextOffset: null, totalCount: 0 }
      }
      const result = await getTopSubjects({
        limit: PAGE_SIZE,
        offset: pageParam,
        kg,
        includeHidden: includeHidden(),
      })
      const subjects = result.results ?? []
      return {
        results: subjects,
        nextOffset:
          subjects.length === PAGE_SIZE ? pageParam + PAGE_SIZE : null,
        totalCount: result.metadata?.totalCount ?? subjects.length,
      }
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset,
    enabled: !!user()?.uid && activeKgID() !== undefined && isEnabled(),
    staleTime: 0, // Always refetch — subjects change after every sync
    gcTime: FIVE_MINUTES_MS,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }))

  // Listen for memory updates (deletions) and invalidate subjects query
  // When memories are deleted, orphaned subjects are cleaned up, so we need to refresh
  createEffect(
    () => user()?.uid,
    (uid) => {
      const handleMemoryUpdate = () => {
        queryClient.invalidateQueries({
          queryKey: ["top-subjects", uid],
        })
      }

      if (uid) {
        return onMemoryUpdated(handleMemoryUpdate)
      }
    }
  )

  const updateSubjectInCache = (
    subjectId: string,
    updates: Partial<Pick<Subject, "subjectText" | "description">>
  ) => {
    const uid = user()?.uid
    if (!uid) return

    // Every visibility variant of this graph's list holds the subject.
    queryClient.setQueriesData(
      { queryKey: ["top-subjects", uid, activeKgID()] },
      (
        oldData:
          | {
              pages: {
                results: Subject[]
                nextOffset: number | null
                totalCount: number
              }[]
            }
          | undefined
      ) => {
        if (!oldData) return oldData
        return {
          ...oldData,
          pages: oldData.pages.map((page) => ({
            ...page,
            results: page.results.map((subject) =>
              subject.id === subjectId ? { ...subject, ...updates } : subject
            ),
          })),
        }
      }
    )
  }

  return {
    // All subjects from all loaded pages
    subjects: () =>
      query.isPending
        ? []
        : (queryData(query)?.pages.flatMap((page) => page.results) ?? []),
    // Just the first page (top 15) for AI context
    topSubjects: () =>
      query.isPending ? [] : (queryData(query)?.pages[0]?.results ?? []),
    // Total count from API metadata (falls back to loaded count)
    totalCount: () =>
      query.isPending
        ? 0
        : (queryData(query)?.pages[0]?.totalCount ??
          queryData(query)?.pages.flatMap((p) => p.results).length ??
          0),
    isLoading: () =>
      query.isPending &&
      !!user()?.uid &&
      activeKgID() !== undefined &&
      isEnabled(),
    isPending: () => query.isPending,
    isFetchingNextPage: () => query.isFetchingNextPage,
    hasNextPage: () => !!query.hasNextPage,
    fetchNextPage: () => query.fetchNextPage(),
    error: () => (query.error ? query.error.message : null),
    refetch: () => query.refetch(),
    updateSubjectInCache,
  }
}

import { queryData } from "@/lib/queryData"
import { useInfiniteQuery } from "@tanstack/solid-query"
import { InsightReport, listInsights } from "@/api/insights"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"

const PAGE_SIZE = 5

/**
 * useInsightHistory exposes the user's stored insight reports (newest first) for
 * browsing past digests. Paginated via the GET /insights endpoint; the active
 * report is selected by the caller. The query key is shared with
 * `useInsightReport.generate`, which invalidates it after a new report lands.
 */
export function useInsightHistory() {
  const { user } = useAuth()
  // Scope to the RESOLVED kg_id (not the ?graph= alias) so history reads the
  // active graph's owner namespace. See useAtlasStatus for the full rationale.
  const activeKgID = useActiveGraphKgID()

  const query = useInfiniteQuery(() => ({
    queryKey: ["insight-history", user()?.uid, activeKgID()],
    queryFn: async ({ pageParam = 0 }) => {
      const kg = activeKgID()
      if (kg === undefined) return { items: [], nextOffset: null }
      const res = await listInsights({
        limit: PAGE_SIZE,
        offset: pageParam,
        kg,
      })
      if (res.err) throw res.err
      const items = res.ok ?? []
      return {
        items,
        nextOffset: items.length === PAGE_SIZE ? pageParam + PAGE_SIZE : null,
      }
    },
    initialPageParam: 0,
    getNextPageParam: (last: { nextOffset: number | null }) => last.nextOffset,
    enabled: !!user()?.uid && activeKgID() !== undefined,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  }))

  return {
    reports: (): InsightReport[] =>
      query.isPending
        ? []
        : (queryData(query)?.pages.flatMap((p) => p.items) ?? []),
    isLoading: () => query.isPending,
    isError: () => query.isError,
    isFetchingNextPage: () => query.isFetchingNextPage,
    hasNextPage: () => !!query.hasNextPage,
    fetchNextPage: () => query.fetchNextPage(),
    refetch: () => query.refetch(),
  }
}

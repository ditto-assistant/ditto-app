import type { InfiniteData, QueryClient } from "@tanstack/solid-query"
import type { FeedbackType } from "@/api/pairFeedback"
import type { Memory } from "@/types/memory"

type FeedPages = InfiniteData<{ items: Memory[] }>

/**
 * Put a rating the server has just stored on its turn in every cached chat
 * feed. Invalidating the feeds instead downloads every loaded page of the open
 * chat again to learn a value this device already has.
 *
 * `null` means the rating was removed. Each save replaces the stored comment,
 * so a rating without one clears it.
 */
export function applyPairFeedback(
  queryClient: QueryClient,
  uid: string,
  pairId: string,
  feedback: { type: FeedbackType; comment?: string } | null
): void {
  const rate = (item: Memory): Memory =>
    item.id === pairId
      ? {
          ...item,
          feedbackType: feedback?.type,
          feedbackComment: feedback?.comment || undefined,
        }
      : item

  const feeds = queryClient
    .getQueryCache()
    .findAll({ queryKey: ["conversations", uid] })
  for (const { queryKey, state } of feeds) {
    const { dataUpdatedAt, isInvalidated, fetchStatus } = state
    const data = state.data as FeedPages | undefined
    const rated = data?.pages?.some((page) =>
      page.items.some((item) => item.id === pairId)
    )
    if (data && rated) {
      // The rest of the feed is no newer than it was: keep its age, so a stale
      // feed still refreshes when it is next shown.
      queryClient.setQueryData<FeedPages>(
        queryKey,
        {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map(rate),
          })),
        },
        { updatedAt: dataUpdatedAt }
      )
    }
    // A write clears the stale mark, so put it back. And a read already on its
    // way may have left before the save, and would restore the old rating.
    if ((rated && isInvalidated) || fetchStatus !== "idle") {
      void queryClient.invalidateQueries({ queryKey, exact: true })
    }
  }
}

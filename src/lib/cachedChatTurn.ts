import type { InfiniteData, QueryClient } from "@tanstack/solid-query"
import type { Memory } from "@/types/memory"

type FeedPages = InfiniteData<{ items: Memory[] }>

const feedsOf = (queryClient: QueryClient, uid: string) =>
  queryClient.getQueryCache().findAll({ queryKey: ["conversations", uid] })

const holdsTurn = (data: FeedPages | undefined, pairId: string): boolean =>
  !!data?.pages?.some((page) => page.items.some((item) => item.id === pairId))

/** Whether any cached chat feed of this account already has the turn. */
export function hasCachedTurn(
  queryClient: QueryClient,
  uid: string,
  pairId: string
): boolean {
  return feedsOf(queryClient, uid).some(({ state }) =>
    holdsTurn(state.data as FeedPages | undefined, pairId)
  )
}

/**
 * Put a change the server has just stored on its turn in every cached chat
 * feed. Invalidating the feeds instead downloads every loaded page of the open
 * chat again to learn a value this device already has.
 */
export function updateCachedTurn(
  queryClient: QueryClient,
  uid: string,
  pairId: string,
  change: (turn: Memory) => Memory
): void {
  for (const { queryKey, state } of feedsOf(queryClient, uid)) {
    const { dataUpdatedAt, isInvalidated, fetchStatus } = state
    const data = state.data as FeedPages | undefined
    const held = holdsTurn(data, pairId)
    if (data && held) {
      // The rest of the feed is no newer than it was: keep its age, so a stale
      // feed still refreshes when it is next shown.
      queryClient.setQueryData<FeedPages>(
        queryKey,
        {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) =>
              item.id === pairId ? change(item) : item
            ),
          })),
        },
        { updatedAt: dataUpdatedAt }
      )
    }
    // A write clears the stale mark, so put it back. And a read already on its
    // way may have left before the save, and would restore the old value, even
    // in a feed that does not hold the turn yet.
    if ((held && isInvalidated) || fetchStatus !== "idle") {
      void queryClient.invalidateQueries({ queryKey, exact: true })
    }
  }
}

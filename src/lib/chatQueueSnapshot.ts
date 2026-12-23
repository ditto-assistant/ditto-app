import { type QueryKey, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import type { ChatQueueState } from "@/lib/chatSocketBridge"
import { useQueryCacheRevision } from "@/lib/untrackedQueryData"

/**
 * One agent's queued/failed chat turns, read from the QueryClient cache
 * WITHOUT joining Solid's async graph (DITTO-2553).
 *
 * The chat queue (`GET /agents/:id/chat/messages`) is secondary data: failed
 * prompts in the feed, Queue-vs-Send in the composer. Read through the query's
 * `.data`, its pending entry for a newly opened thread held the whole thread
 * switch — sidebar highlight, header, URL and feed — until that request
 * answered, because Solid 2 keeps a write's consistent view until every async
 * read it affects settles. Measured on production, an uncached agent produced
 * no DOM change at all for 547 ms after the click; in the simulator, slowing
 * only this request to 1.5 s delayed the switch by exactly 1.5 s.
 *
 * Here the key is tracked, so a switch recomputes at once against whatever the
 * cache holds for the new thread (usually nothing yet, which reads as "no
 * queue"), and `useQueryCacheRevision` re-reads it on every cache event: the
 * REST answer landing, and each socket reducer's `setQueryData`. The fetch
 * itself is still the caller's `useQuery`.
 *
 * Returns undefined while the entry has no successful data (never fetched, or
 * failed with nothing cached), matching the old `status === "success"` gate.
 */
export function useChatQueueSnapshot(
  queryKey: Accessor<QueryKey>
): Accessor<ChatQueueState | undefined> {
  const client = useQueryClient()
  const revision = useQueryCacheRevision(queryKey)
  // equals: false — every cache revision propagates, even one that hands back
  // the same data reference, so nothing here depends on writers replacing
  // the object rather than patching it.
  return createMemo(
    () => {
      const key = queryKey()
      revision()
      const state = client.getQueryState<ChatQueueState>(key)
      if (!state || state.status !== "success") return undefined
      return state.data
    },
    { equals: false }
  )
}

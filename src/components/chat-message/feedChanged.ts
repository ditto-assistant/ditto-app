import { type QueryClient, useQueryClient } from "@tanstack/solid-query"
import type { FeedPairAddress } from "@/api/conversationFeed"

/**
 * A lazy read answered 409: the turn changed since the feed page was read (a
 * Router turn grows in place). Reload that thread's feed; the new page
 * carries the new revision, which re-keys every open lazy read of the turn
 * and so restarts it against the current content.
 *
 * Outside a QueryClientProvider (a component rendered on its own) there is
 * no feed to reload, and nothing to do.
 */
export function useFeedChanged(): (address: FeedPairAddress) => void {
  let queryClient: QueryClient | undefined
  try {
    queryClient = useQueryClient()
  } catch {
    queryClient = undefined
  }
  return (address) => {
    if (!queryClient || !claimReload(address)) return
    void queryClient
      .invalidateQueries(
        {
          predicate: (query) =>
            query.queryKey[0] === "conversations" &&
            query.queryKey[2] === address.graph &&
            query.queryKey[3] === address.session,
        },
        // A reload already on its way will carry the new revision; cancelling
        // it to start another would only delay that. A failed refetch rejects,
        // so the claim is released and the next 409 can ask again.
        { cancelRefetch: false, throwOnError: true }
      )
      .catch(() => releaseReload(address))
  }
}

const reloadKey = (address: FeedPairAddress) =>
  `${address.graph}\0${address.session}\0${address.pairId}\0${address.revision}`
function releaseReload(address: FeedPairAddress) {
  reloads.delete(reloadKey(address))
}

/** One reload per stale revision of a pair, however many reads saw it. */
const RELOAD_WINDOW_MS = 10_000
const reloads = new Map<string, number>()
function claimReload(address: FeedPairAddress): boolean {
  const key = reloadKey(address)
  const now = Date.now()
  const last = reloads.get(key)
  if (last !== undefined && now - last < RELOAD_WINDOW_MS) return false
  reloads.set(key, now)
  // Bounded: forget claims older than the window.
  if (reloads.size > 256)
    for (const [stale, at] of reloads)
      if (now - at >= RELOAD_WINDOW_MS) reloads.delete(stale)
  return true
}

/** Test seam: forget which revisions already reloaded. */
export function resetFeedReloads() {
  reloads.clear()
}

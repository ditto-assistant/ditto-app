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
    void queryClient
      ?.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === "conversations" &&
          query.queryKey[2] === address.graph &&
          query.queryKey[3] === address.session,
      })
      .catch(() => undefined)
  }
}

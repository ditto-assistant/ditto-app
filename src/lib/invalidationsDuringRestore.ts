import type { InvalidateQueryFilters, QueryClient } from "@tanstack/solid-query"

/**
 * Makes invalidations count that happen before the saved cache is restored.
 *
 * The app can mount, and the chat socket connect, before the saved cache has
 * been read from disk. Both ask for a refresh of what may have changed while
 * the app was closed, but find nothing to mark: the saved entries arrive
 * afterwards, look fresh, and are shown without a refetch. So remember those
 * requests and mark the restored entries they were meant for. A query refetches
 * a marked entry when it mounts, which is right after the restore.
 *
 * Call the returned function once, when the restore has ended.
 */
export function keepInvalidationsThroughRestore(
  client: QueryClient
): () => void {
  const requests: { filters: InvalidateQueryFilters; at: number }[] = []
  const invalidateQueries = client.invalidateQueries
  client.invalidateQueries = (filters = {}, options) => {
    requests.push({ filters, at: Date.now() })
    return invalidateQueries.call(client, filters, options)
  }

  return () => {
    client.invalidateQueries = invalidateQueries
    // Whether a query was mounted or fetching then says nothing about the
    // restored entry, so only what identifies the query still applies.
    for (const { filters, at } of requests.splice(0)) {
      const { queryKey, exact, predicate } = filters
      for (const query of client
        .getQueryCache()
        .findAll({ queryKey, exact, predicate }))
        if (query.state.data !== undefined && query.state.dataUpdatedAt < at)
          query.invalidate()
    }
  }
}

import { UseInfiniteQueryResult, useInfiniteQuery } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { PageParams } from "@/api/services"

interface PaginatedResult<T> {
  ok?: {
    items: T[] | null
    nextPage?: number
    prevPage?: number
    pageSize: number
  }
  err?: string
}

/**
 * Creates a paginated infinite query for fetching data with automatic pagination handling.
 *
 * @param queryKey - Unique key for the query cache
 * @param fetcher - Function that fetches paginated data
 * @param userId - Accessor function that returns the current user ID
 * @param pageSize - Number of items per page (default: 20)
 * @returns An infinite query result with automatic pagination
 */
export function createPaginatedQuery<T>(
  queryKey: string,
  fetcher: (params: PageParams) => Promise<PaginatedResult<T>>,
  userId: () => string | undefined,
  pageSize = 20
) {
  return useInfiniteQuery(() => ({
    queryKey: [queryKey, userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = { page: pageParam as number, pageSize }
      const result = await fetcher(params)
      if (result.err) throw new Error(result.err)
      return result.ok
    },
    initialPageParam: 1,
    getPreviousPageParam: (page) => page?.prevPage,
    getNextPageParam: (page) => {
      if (!page || !page.items) return undefined
      if (page.items.length < page.pageSize) return undefined
      return page.nextPage
    },
    enabled: !!userId(),
    placeholderData: (prev) => prev ?? undefined,
  }))
}

/**
 * Unwraps a Result type, throwing an error if the result contains an error.
 *
 * @param result - Result object with ok or err property
 * @returns The unwrapped data from the ok property
 * @throws Error if result contains an error or no data
 */
export function unwrapResult<T>(result: { ok?: T; err?: string }): T {
  if (result.err) throw new Error(result.err)
  if (result.ok === undefined) throw new Error("No data returned")
  return result.ok
}

/**
 * Automatically fetches all pages of an infinite query when more pages are available.
 * Uses createMemo for reactive tracking of query state.
 *
 * @param query - The infinite query result to auto-fetch pages for
 */
export function useAutoFetchAllPages<TData, TError>(
  query: UseInfiniteQueryResult<TData, TError>
) {
  createMemo(() => {
    if (query.hasNextPage && !query.isFetchingNextPage) {
      query.fetchNextPage()
    }
  })
}

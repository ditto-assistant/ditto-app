import { hashKey, useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import {
  fetchReceiptsPage,
  type ReceiptPageAnchor,
  type ReceiptsPage,
  ReceiptsResponseSchema,
} from "@/api/receipts"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { withCachedQueryData } from "@/lib/untrackedQueryData"

/** Key segments that scope a result set: the name, filters and page size. */
const SCOPE_SEGMENTS = 5

/** The receipts query key: scope segments, then the page, then the account. */
export function receiptsPageKey(
  current: ReceiptsPageArgs,
  uid: string | undefined
): readonly unknown[] {
  return [
    "me-receipts",
    current.leg,
    current.app,
    current.days,
    current.pageSize,
    current.page,
    current.anchor.offset,
    current.anchor.after?.timestamp ?? null,
    current.anchor.after?.id ?? null,
    uid,
  ]
}

/**
 * The rows to keep on screen while the next page loads: the previous page's,
 * but only when it is a page of the same result set, for the same signed-in
 * account (the uid is the last key segment) and the same filters and page
 * size. After an account switch or a filter change nothing stands in, so the
 * new result set shows its own loading state.
 */
export function samePagingPlaceholder<T>(
  currentKey: readonly unknown[],
  previous: T | undefined,
  previousQuery: { queryKey: readonly unknown[] } | undefined
): T | undefined {
  const previousKey = previousQuery?.queryKey
  const uid = currentKey.at(-1)
  if (!uid || !previousKey || previousKey.at(-1) !== uid) return undefined
  for (let i = 0; i < SCOPE_SEGMENTS; i++) {
    if (previousKey[i] !== currentKey[i]) return undefined
  }
  return previous
}

export interface ReceiptsPageArgs {
  leg: string
  app: string
  days: number
  page: number
  pageSize: number
  anchor: ReceiptPageAnchor
}

/**
 * One page of Settings → Receipts. Pages after the first are anchored to the
 * last receipt the previous page showed (see fetchReceiptsPage), and the
 * anchor is part of the key so a page keeps the rows it was opened with.
 *
 * Paging keeps the current rows on screen (dimmed) until the next page
 * arrives, so the table and the focused pager button never unmount. Only pages
 * of the same result set are kept: another account's or another filter's rows
 * must never stand in.
 */
export function useReceiptsPage(args: Accessor<ReceiptsPageArgs>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const key = createMemo(() => receiptsPageKey(args(), user()?.uid))

  // solid-query v6 gives a placeholderData function no previous page, so the
  // page being left is remembered here.
  let requestedKey: readonly unknown[] | undefined
  let lastPage: { queryKey: readonly unknown[]; data: ReceiptsPage } | undefined
  const keptPage = createMemo(() => {
    const queryKey = key()
    if (requestedKey && hashKey(requestedKey) !== hashKey(queryKey)) {
      const data = queryClient.getQueryData<ReceiptsPage>(requestedKey)
      if (data) lastPage = { queryKey: requestedKey, data }
    }
    requestedKey = queryKey
    return samePagingPlaceholder(queryKey, lastPage?.data, lastPage)
  })

  const query = useQuery<ReceiptsPage, Error, ReceiptsPage, readonly unknown[]>(
    () => {
      const current = args()
      const queryUser = user()
      return {
        queryKey: key(),
        enabled: !!queryUser?.uid,
        staleTime: 30_000,
        placeholderData: keptPage(),
        queryFn: ({ signal }) =>
          fetchReceiptsPage(
            (path) =>
              fetchDittoAPIOrThrow(path, ReceiptsResponseSchema, {
                signal,
                user: queryUser ?? undefined,
              }),
            current
          ),
      }
    }
  )
  // Read from the cache: a reader of `query.data` that is showing the kept
  // page throws when the fetch behind it fails.
  return withCachedQueryData(query, key, { placeholderData: keptPage })
}

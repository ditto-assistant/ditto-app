import { useQuery } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  fetchReceiptsPage,
  type ReceiptPageAnchor,
  type ReceiptsPage,
  ReceiptsResponseSchema,
} from "@/api/receipts"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * The rows to keep on screen while the next page loads: the previous page's,
 * but only when it belongs to the same signed-in account (the uid is the last
 * key segment). After an account switch nothing stands in for the new
 * account's receipts.
 */
export function sameAccountPlaceholder<T>(
  uid: string | undefined,
  previous: T | undefined,
  previousQuery: { queryKey: readonly unknown[] } | undefined
): T | undefined {
  return uid && previousQuery?.queryKey.at(-1) === uid ? previous : undefined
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
 */
export function useReceiptsPage(args: Accessor<ReceiptsPageArgs>) {
  const { user } = useAuth()
  return useQuery<ReceiptsPage, Error, ReceiptsPage, readonly unknown[]>(() => {
    const current = args()
    const queryUser = user()
    const uid = queryUser?.uid
    return {
      queryKey: [
        "me-receipts",
        current.leg,
        current.app,
        current.days,
        current.page,
        current.anchor.offset,
        current.anchor.after?.timestamp ?? null,
        current.anchor.after?.id ?? null,
        uid,
      ],
      enabled: !!uid,
      staleTime: 30_000,
      // Paging keeps the current rows on screen (dimmed) until the next page
      // arrives, so the table and pager never collapse under the pointer.
      // Only the same signed-in account's rows are kept: after an account
      // switch the previous account's receipts must never stand in.
      placeholderData: (previous, previousQuery) =>
        sameAccountPlaceholder(uid, previous, previousQuery),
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
  })
}

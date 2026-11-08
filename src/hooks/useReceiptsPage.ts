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
      placeholderData: (previous: ReceiptsPage | undefined) => previous,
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

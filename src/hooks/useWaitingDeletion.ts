import {
  DeletionRequestSchema,
  LATEST_DELETION_URL,
} from "@/api/accountDeletion"
import { queryClient } from "@/lib/queryClient"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

const KEY = "account-deletion"

/** The deletion of this account while it waits and can be taken back. */
export function useWaitingDeletion() {
  const query = useDittoQuery({
    queryKey: KEY,
    url: LATEST_DELETION_URL,
    schema: DeletionRequestSchema,
    staleTime: 0,
  })
  return () => {
    const request = queryData(query)
    return request?.waitsUntil
      ? { id: request.id, until: new Date(request.waitsUntil) }
      : undefined
  }
}

/** After asking for a deletion or taking one back. */
export const refreshWaitingDeletion = () =>
  queryClient.invalidateQueries({ queryKey: [KEY] })

import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

const ClearSearchHistorySchema = z.object({ deleted: z.number() })

/**
 * Delete the saved text of this person's searches in their Personal Space.
 * Searches in other Spaces are not included, and memories are not touched.
 */
export function clearSearchHistory(
  uid: string
): Promise<Result<z.infer<typeof ClearSearchHistorySchema>>> {
  return fetchDittoAPI(
    `/api/v5/users/${encodeURIComponent(uid)}/search-history`,
    ClearSearchHistorySchema,
    { method: "DELETE", expectedUserID: uid }
  )
}

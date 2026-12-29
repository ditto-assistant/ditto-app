import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

const requestsURL = (userId: string) =>
  `/api/v4/users/${encodeURIComponent(userId)}/privacy/requests`

/** The account's latest deletion request; 404 if there never was one. */
export const LATEST_DELETION_URL = (userId: string) =>
  `${requestsURL(userId)}/latest`

export const DeletionRequestSchema = z.object({
  id: z.string(),
  status: z.string(),
  /**
   * Only while the deletion waits before its first step: it is done by then at
   * the latest, and can be taken back until it starts.
   */
  waitsUntil: z.string().nullish(),
})

/** Takes back a deletion that waits. */
export function cancelAccountDeletion(id: string) {
  return fetchDittoAPI(
    (userId) => `${requestsURL(userId)}/${encodeURIComponent(id)}/cancel`,
    DeletionRequestSchema,
    { method: "POST" }
  )
}

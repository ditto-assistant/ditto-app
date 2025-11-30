import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

// Response schemas
export const SyncStatusSchema = z.object({
  stage: z.number().nullable().optional(),
  status: z.string(),
})
export type SyncStatus = z.infer<typeof SyncStatusSchema>

export const SyncStatusResponseSchema = z.record(z.string(), SyncStatusSchema)
export type SyncStatusResponse = z.infer<typeof SyncStatusResponseSchema>

export async function startSync(
  userID: string,
  messageID: string
): Promise<Result<void>> {
  try {
    const response = await fetchWithDittoHeaders(() => routes.kgSyncUser, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_id: userID,
        message_id: messageID,
      }),
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      return { ok: undefined }
    } else {
      return { err: `Failed to start sync. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Failed to start sync. Error: ${error}` }
  }
}

export async function getSyncStatus(
  userID: string,
  messageIDs: string[]
): Promise<Result<Map<string, SyncStatus>>> {
  if (messageIDs.length === 0) {
    return { ok: new Map() }
  }

  try {
    const response = await fetchWithDittoHeaders(
      () => routes.syncStatus(userID),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message_ids: messageIDs,
        }),
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedResponse = SyncStatusResponseSchema.safeParse(rawData)
      if (!validatedResponse.success) {
        return {
          err: `Failed to get sync status: Invalid response data: ${validatedResponse.error.flatten()}`,
        }
      }

      return { ok: new Map(Object.entries(validatedResponse.data)) }
    } else {
      return { err: `Failed to get sync status. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Failed to get sync status. Error: ${error}` }
  }
}

import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

// Response schemas
export const SyncResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  jobId: z.string().optional(),
  status: z.string(),
})
export type SyncResponse = z.infer<typeof SyncResponseSchema>

export const SyncStatusResponseSchema = z.object({
  messageId: z.string().optional(),
  status: z.string(),
  startedAt: z.string().optional(),
  updatedAt: z.string().optional(),
  progress: z.number().optional(),
  error: z.string().optional(),
})
export type SyncStatusResponse = z.infer<typeof SyncStatusResponseSchema>

export async function startSync(
  userID: string,
  messageID: string
): Promise<Result<SyncResponse>> {
  try {
    const response = await fetchWithDittoHeaders(
      () => routes.kgSyncUser(userID),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: messageID,
        }),
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedResponse = SyncResponseSchema.safeParse(rawData)
      if (!validatedResponse.success) {
        return {
          err: `Failed to start sync: Invalid response data: ${validatedResponse.error.flatten()}`,
        }
      }
      return { ok: validatedResponse.data }
    } else {
      return { err: `Failed to start sync. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Failed to start sync. Error: ${error}` }
  }
}

export async function getSyncStatus(
  userID: string,
  messageID?: string
): Promise<Result<SyncStatusResponse>> {
  try {
    const url = new URL(routes.kgSyncStatus(userID))
    if (messageID) {
      url.searchParams.set("message_id", messageID)
    }

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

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

      return { ok: validatedResponse.data }
    } else {
      return { err: `Failed to get sync status. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Failed to get sync status. Error: ${error}` }
  }
}

// Legacy SyncStatus type for backwards compatibility with useMemorySync
export type SyncStatus = {
  stage: number
  status: string
}

/**
 * Batch version of getSyncStatus for backwards compatibility.
 * Polls each message ID individually and returns a Map.
 */
export async function getSyncStatusBatch(
  userID: string,
  messageIDs: string[]
): Promise<Result<Map<string, SyncStatus>>> {
  try {
    // Poll each message ID individually and collect results
    const results = await Promise.all(
      messageIDs.map(async (messageID) => {
        const result = await getSyncStatus(userID, messageID)
        return { messageID, result }
      })
    )

    const statusMap = new Map<string, SyncStatus>()

    for (const { messageID, result } of results) {
      if (result.ok) {
        // Convert SyncStatusResponse to SyncStatus
        // Map backend status to stage numbers
        const stage =
          result.ok.status === "pending"
            ? 1
            : result.ok.status === "processing"
              ? 2
              : result.ok.status === "completed"
                ? 3
                : 0
        statusMap.set(messageID, {
          stage,
          status: result.ok.status,
        })
      }
    }

    return { ok: statusMap }
  } catch (error) {
    return { err: `Failed to get sync statuses. Error: ${error}` }
  }
}

import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { getToken } from "@/api/auth"

const PersonalitySyncStatusSchema = z.object({
  status: z.string(),
  startedAt: z.string().nullable().optional(),
  lastUpdated: z.string().nullable().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
})

export type PersonalitySyncStatus = z.infer<typeof PersonalitySyncStatusSchema>

export type UpdatePersonalitySyncStatusRequest = {
  status: string
  message?: string
  error?: string
}

export async function getPersonalitySyncStatus(
  userID: string
): Promise<PersonalitySyncStatus | Error> {
  const tok = await getToken()
  if (tok.err) {
    return new Error(`Unable to get token: ${tok.err}`)
  }
  if (!tok.ok) {
    return new Error("No token")
  }

  try {
    const response = await fetch(
      `${BASE_URL}/api/v3/users/${userID}/personality-sync-status`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tok.ok.token}`,
        },
      }
    )

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to get sync status: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()

    const validatedData = PersonalitySyncStatusSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error getting personality sync status:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

export async function updatePersonalitySyncStatus(
  userID: string,
  request: UpdatePersonalitySyncStatusRequest
): Promise<void | Error> {
  const tok = await getToken()
  if (tok.err) {
    return new Error(`Unable to get token: ${tok.err}`)
  }
  if (!tok.ok) {
    return new Error("No token")
  }

  try {
    const response = await fetch(
      `${BASE_URL}/api/v3/users/${userID}/personality-sync-status`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tok.ok.token}`,
        },
        body: JSON.stringify(request),
      }
    )

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to update sync status: HTTP ${response.status} - ${errorText}`
      )
    }
  } catch (error) {
    console.error("Error updating personality sync status:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}
